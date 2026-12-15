/**
 * jsdom has no 2D canvas. Fabric only needs the context to exist for our tests
 * (we test geometry and data flow, not pixels), so every drawing call is a no-op.
 */
type Fn = (...args: never[]) => unknown;

const noop = () => undefined;

const imageData = (w = 1, h = 1) => ({
  width: w,
  height: h,
  data: new Uint8ClampedArray(Math.max(1, w * h * 4)),
});

const special: Record<string, Fn> = {
  measureText: (text: string) => ({
    width: String(text).length * 8,
    actualBoundingBoxAscent: 8,
    actualBoundingBoxDescent: 2,
    fontBoundingBoxAscent: 8,
    fontBoundingBoxDescent: 2,
  }),
  getImageData: (_x: number, _y: number, w: number, h: number) => imageData(w, h),
  createImageData: (w: number, h: number) => imageData(w, h),
  createLinearGradient: () => ({ addColorStop: noop }),
  createRadialGradient: () => ({ addColorStop: noop }),
  createConicGradient: () => ({ addColorStop: noop }),
  createPattern: () => ({ setTransform: noop }),
  getLineDash: () => [],
  getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  isPointInPath: () => false,
  isPointInStroke: () => false,
};

function createContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const state: Record<string | symbol, unknown> = {
    canvas,
    globalAlpha: 1,
    lineWidth: 1,
    font: "10px sans-serif",
    fillStyle: "#000000",
    strokeStyle: "#000000",
    globalCompositeOperation: "source-over",
    imageSmoothingEnabled: true,
  };
  return new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === "string" && prop in special) return special[prop];
      return noop;
    },
    set(target, prop, value: unknown) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();

Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  value(this: HTMLCanvasElement) {
    let ctx = contexts.get(this);
    if (!ctx) {
      ctx = createContext(this);
      contexts.set(this, ctx);
    }
    return ctx;
  },
});
