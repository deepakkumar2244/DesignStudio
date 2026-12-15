import numpy as np
import pytest

from dsai.core.types import RunContext, Tier
from dsai.pipelines import get
from dsai.pipelines import face_swap


@pytest.fixture
def portraits(monkeypatch):
    target = np.full((120, 120, 4), (25, 60, 100, 180), np.uint8)
    source = np.full((100, 100, 3), (210, 140, 80), np.uint8)
    points = np.array([[37, 39], [63, 39], [50, 55], [40, 68], [60, 68]], np.float32)
    donor = 22.0, 20.0, 56.0, 64.0, points
    dest = 32.0, 30.0, 56.0, 64.0, points + 10
    monkeypatch.setattr(face_swap, "detect_faces", lambda image: [donor] if image is source else [dest])
    return target, source, dest


def test_registered_composite_preserves_outside_and_original(portraits):
    target, source, _ = portraits
    spec = get("face-swap")
    assert spec.needs_reference and spec.models[Tier.BEST] == ("yunet-face",)
    result = spec.run(target, None, {"permissionConfirmed": True, "harmonize": 0}, Tier.BEST, RunContext(reference=source))
    assert result.image.shape == target.shape
    assert tuple(result.image[60, 60, :3]) == (210, 140, 80)
    assert tuple(result.image[0, 0, :3]) == (25, 60, 100)
    assert np.array_equal(result.image[..., 3], target[..., 3])
    assert np.all(target[..., 0] == 25)


def test_requires_confirmation_and_reference(portraits):
    target, source, _ = portraits
    with pytest.raises(ValueError, match="permission"):
        face_swap.run_face_swap(target, None, {"permissionConfirmed": "true"}, Tier.BEST, RunContext(reference=source))
    with pytest.raises(ValueError, match="source portrait"):
        face_swap.run_face_swap(target, None, {"permissionConfirmed": True}, Tier.BEST, RunContext())


def test_rejects_ambiguous_portrait(monkeypatch, portraits):
    target, source, face = portraits
    monkeypatch.setattr(face_swap, "detect_faces", lambda _: [face, face])
    with pytest.raises(ValueError, match="source image must contain exactly one"):
        face_swap.run_face_swap(target, None, {"permissionConfirmed": True}, Tier.BEST, RunContext(reference=source))
