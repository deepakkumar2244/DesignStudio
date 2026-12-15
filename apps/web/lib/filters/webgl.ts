/**
 * WebGL filter renderer (runs inside the filter Web Worker on an OffscreenCanvas).
 * The shader runs the shader stage exactly like `adjustColor` in colorMath.ts, then looks up
 * the baked tone-stage LUT (`buildToneLut`) when there is one.
 */
import { LUT_SIZE, type FilterParams } from "./colorMath";

const VERTEX = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAGMENT = `
precision highp float;
uniform sampler2D u_image;
uniform sampler2D u_lut;
uniform float u_lutSize;
uniform float u_useLut;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_exposure;
uniform float u_temperature;
uniform float u_tint;
varying vec2 v_uv;

vec3 lutLookup(vec3 c) {
  float size = u_lutSize;
  float b = c.b * (size - 1.0);
  float b0 = floor(b);
  float b1 = min(b0 + 1.0, size - 1.0);
  float f = b - b0;
  float y = (c.g * (size - 1.0) + 0.5) / size;
  vec2 uv0 = vec2((b0 * size + c.r * (size - 1.0) + 0.5) / (size * size), y);
  vec2 uv1 = vec2((b1 * size + c.r * (size - 1.0) + 0.5) / (size * size), y);
  return mix(texture2D(u_lut, uv0).rgb, texture2D(u_lut, uv1).rgb, f);
}

void main() {
  vec4 px = texture2D(u_image, v_uv);
  vec3 c = px.rgb * pow(2.0, u_exposure * 2.0);
  c += u_brightness * 0.4;
  c = (c - 0.5) * (1.0 + u_contrast) + 0.5;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.0 + u_saturation);
  c.r += u_temperature * 0.1;
  c.b -= u_temperature * 0.1;
  c += vec3(0.05, -0.1, 0.05) * u_tint;
  c = clamp(c, 0.0, 1.0);
  if (u_useLut > 0.5) c = lutLookup(c);
  gl_FragColor = vec4(c, px.a);
}`;

type GL = WebGLRenderingContext | WebGL2RenderingContext;

function compile(gl: GL, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Could not create shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`Shader error: ${gl.getShaderInfoLog(shader) ?? "unknown"}`);
  }
  return shader;
}

function texture(gl: GL): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error("Could not create texture");
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

/** A baked tone-stage LUT and the key it was built for. */
export interface ToneLut {
  key: string;
  data: Uint8Array;
}

export interface GLFilterRenderer {
  readonly maxTextureSize: number;
  render(source: ImageBitmap | OffscreenCanvas, params: FilterParams, lut: ToneLut | null): ImageBitmap;
}

/** Returns null when WebGL is not available in this context. */
export function createGLRenderer(): GLFilterRenderer | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  const canvas = new OffscreenCanvas(1, 1);
  const options = { premultipliedAlpha: false, preserveDrawingBuffer: false, antialias: false };
  const gl = (canvas.getContext("webgl2", options) ?? canvas.getContext("webgl", options)) as GL | null;
  if (!gl) return null;

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, "a_pos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = (name: string) => gl.getUniformLocation(program, name);
  const imageTex = texture(gl);
  const lutTex = texture(gl);
  gl.uniform1i(u("u_image"), 0);
  gl.uniform1i(u("u_lut"), 1);
  gl.uniform1f(u("u_lutSize"), LUT_SIZE);

  let boundLut: string | null = null;
  const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

  return {
    maxTextureSize,
    render(source, params, lut) {
      canvas.width = source.width;
      canvas.height = source.height;
      gl.viewport(0, 0, source.width, source.height);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, imageTex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

      if (lut && boundLut !== lut.key) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, lutTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, LUT_SIZE * LUT_SIZE, LUT_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut.data);
        boundLut = lut.key;
      }

      gl.uniform1f(u("u_useLut"), lut ? 1 : 0);
      gl.uniform1f(u("u_brightness"), params.brightness);
      gl.uniform1f(u("u_contrast"), params.contrast);
      gl.uniform1f(u("u_saturation"), params.saturation);
      gl.uniform1f(u("u_exposure"), params.exposure);
      gl.uniform1f(u("u_temperature"), params.temperature);
      gl.uniform1f(u("u_tint"), params.tint);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return canvas.transferToImageBitmap();
    },
  };
}
