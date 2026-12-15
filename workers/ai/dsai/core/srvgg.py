"""Real-ESRGAN general x4v3 (SRVGGNetCompact, BSD-3-Clause) without PyTorch.

The official weights are a PyTorch .pth file. We read its tensors with a *restricted* unpickler (only the
few functions that rebuild tensors are allowed, nothing else can be called), build the same small network
as an ONNX graph, save it next to the .pth once, and run it with ONNX Runtime on CPU.

SRVGGNetCompact: conv3x3(3→64) + PReLU, 32 x [conv3x3(64→64) + PReLU], conv3x3(64→48), PixelShuffle(4),
plus the nearest-neighbour upscaled input (residual).
"""

from __future__ import annotations

import pickle
import zipfile
from collections import OrderedDict
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt

from dsai.core.registry import ModelEntry

UPSCALE = 4

_DTYPES = {"FloatStorage": np.float32, "HalfStorage": np.float16, "DoubleStorage": np.float64, "LongStorage": np.int64, "IntStorage": np.int32}


class _Storage:
    def __init__(self, dtype: Any) -> None:
        self.dtype = dtype


def _rebuild_tensor(storage: npt.NDArray[Any], offset: int, size: tuple[int, ...], stride: tuple[int, ...], *_: Any) -> npt.NDArray[Any]:
    if not size:
        return storage[offset : offset + 1].reshape(())
    item = storage.itemsize
    return np.lib.stride_tricks.as_strided(storage[offset:], shape=size, strides=[s * item for s in stride]).copy()


def _rebuild_parameter(data: npt.NDArray[Any], *_: Any) -> npt.NDArray[Any]:
    return data


class _Unpickler(pickle.Unpickler):
    def __init__(self, file: Any, archive: zipfile.ZipFile, prefix: str) -> None:
        super().__init__(file)
        self.archive, self.prefix = archive, prefix

    def find_class(self, module: str, name: str) -> Any:
        if module == "torch._utils" and name == "_rebuild_tensor_v2":
            return _rebuild_tensor
        if module == "torch._utils" and name == "_rebuild_parameter":
            return _rebuild_parameter
        if module == "torch" and name in _DTYPES:
            return _Storage(_DTYPES[name])
        if module == "collections" and name == "OrderedDict":
            return OrderedDict
        raise pickle.UnpicklingError(f"Refusing to load {module}.{name} from a weights file")

    def persistent_load(self, pid: Any) -> npt.NDArray[Any]:
        # ('storage', storage_type, key, location, numel)
        _, storage_type, key, _, _ = pid
        raw = self.archive.read(f"{self.prefix}/data/{key}")
        return np.frombuffer(raw, dtype=storage_type.dtype)


def load_state_dict(path: Path) -> dict[str, npt.NDArray[np.float32]]:
    """Tensors of a PyTorch zip checkpoint as numpy arrays (no PyTorch, no arbitrary code)."""
    with zipfile.ZipFile(path) as z:
        pkl = next(n for n in z.namelist() if n.endswith("data.pkl"))
        prefix = pkl.rsplit("/", 1)[0]
        with z.open(pkl) as f:
            obj = _Unpickler(f, z, prefix).load()
    for key in ("params_ema", "params"):
        if isinstance(obj, dict) and key in obj:
            obj = obj[key]
    return {k: np.asarray(v, np.float32) for k, v in obj.items()}


def build_onnx(sd: dict[str, npt.NDArray[np.float32]]) -> bytes:
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    convs = sorted({int(k.split(".")[1]) for k in sd if k.endswith(".weight") and sd[k].ndim == 4})
    nodes, inits = [], []
    x = "input"
    for i, idx in enumerate(convs):
        w, b = f"body.{idx}.weight", f"body.{idx}.bias"
        inits += [numpy_helper.from_array(sd[w], w), numpy_helper.from_array(sd[b], b)]
        out = f"conv{i}"
        nodes.append(helper.make_node("Conv", [x, w, b], [out], pads=[1, 1, 1, 1], kernel_shape=[3, 3]))
        x = out
        act = f"body.{idx + 1}.weight"
        if act in sd and sd[act].ndim == 1:  # PReLU slope per channel, shaped (C, 1, 1) for broadcasting
            slope = sd[act].reshape(-1, 1, 1)
            inits.append(numpy_helper.from_array(slope, act))
            nodes.append(helper.make_node("PRelu", [x, act], [f"act{i}"]))
            x = f"act{i}"
    nodes.append(helper.make_node("DepthToSpace", [x], ["shuffled"], blocksize=UPSCALE, mode="CRD"))
    scales = numpy_helper.from_array(np.array([1, 1, UPSCALE, UPSCALE], np.float32), "scales")
    inits.append(scales)
    nodes.append(helper.make_node("Resize", ["input", "", "scales"], ["base"], mode="nearest"))
    nodes.append(helper.make_node("Add", ["shuffled", "base"], ["output"]))
    graph = helper.make_graph(
        nodes,
        "realesr-general-x4v3",
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, [1, 3, None, None])],
        [helper.make_tensor_value_info("output", TensorProto.FLOAT, [1, 3, None, None])],
        inits,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
    model.ir_version = 8
    onnx.checker.check_model(model)
    return model.SerializeToString()


def onnx_path(model: ModelEntry, root: Path) -> Path:
    pth = model.files_for("server")[0].local_path(root)
    return pth.with_suffix(".onnx")


def loader(model: ModelEntry, root: Path) -> Any:
    """ModelCache loader: converts the .pth to ONNX on first use, then opens an ONNX Runtime session."""
    import onnxruntime as ort

    out = onnx_path(model, root)
    pth = model.files_for("server")[0].local_path(root)
    if not out.exists() or out.stat().st_mtime < pth.stat().st_mtime:
        tmp = out.with_suffix(".onnx.part")
        tmp.write_bytes(build_onnx(load_state_dict(pth)))
        tmp.replace(out)
    options = ort.SessionOptions()
    options.log_severity_level = 3
    return ort.InferenceSession(str(out), options, providers=["CPUExecutionProvider"])
