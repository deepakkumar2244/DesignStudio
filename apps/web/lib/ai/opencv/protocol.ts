/** Messages between the main thread and the OpenCV.js worker. Feature batches add more operations. */

export type CvRequest = { id: number; op: "info" };

export type CvResponse = { id: number; ok: true; version: string } | { id: number; ok: false; error: string };
