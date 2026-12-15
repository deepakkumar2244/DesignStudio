/**
 * OpenCV.js worker for Tier 0 (classical) tools in the browser. Feature batches add operations here
 * (grabCut, inpaint, flood fill...). Batch S0 provides loading and a readiness check.
 */
import { getModelFile } from "../modelManager";
import { getModel } from "../registry";
import { evaluateOpenCV, type OpenCV } from "./loadOpenCV";
import type { CvRequest, CvResponse } from "./protocol";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const OPENCV_MODEL = "opencv-js";
const OPENCV_FILE = "opencv/opencv-4.10.0.js";

let cvPromise: Promise<OpenCV> | null = null;

function loadCv(): Promise<OpenCV> {
  if (!cvPromise) {
    cvPromise = getModelFile(getModel(OPENCV_MODEL), OPENCV_FILE)
      .then((buf) => evaluateOpenCV(new TextDecoder().decode(buf)))
      .catch((error: unknown) => {
        cvPromise = null;
        throw error;
      });
  }
  return cvPromise;
}

scope.onmessage = async (event: MessageEvent<CvRequest>) => {
  const request = event.data;
  try {
    switch (request.op) {
      case "info": {
        const cv = await loadCv();
        const version = /OpenCV\s+([\d.]+)/.exec(cv.getBuildInformation())?.[1] ?? "unknown";
        const response: CvResponse = { id: request.id, ok: true, version };
        scope.postMessage(response);
        break;
      }
    }
  } catch (error) {
    const response: CvResponse = { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) };
    scope.postMessage(response);
  }
};
