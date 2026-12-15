"use client";

import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Crop as CropIcon,
  FlipHorizontal2,
  FlipVertical2,
  Italic,
  RotateCcwSquare,
  RotateCwSquare,
  SlidersVertical,
  Underline,
} from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { isStrokeOnlyShape } from "@/lib/engine/shapePaths";
import { GOOGLE_FONTS, findFont } from "@/lib/fonts/googleFonts";
import { rotateAroundCenter, translateLayer } from "@/lib/schema/geometry";
import { blendModeSchema, type BlendMode, type ImageLayer, type Layer, type ShapeLayer, type TextLayer, type TextProps } from "@/lib/schema/project";
import { useEditorStore } from "@/store/editorStore";
import { CropDialog } from "../CropDialog";
import { PanelSection } from "../PanelSection";
import { ArrangeSection } from "./ArrangeSection";
import { ColorField, FieldLabel, NumberField, SliderField, ToggleButton } from "./controls";

/** Records one property edit as an undoable command; rapid edits of the same field merge. */
function useEdit(layer: Layer) {
  const updateLayers = useEditorStore((s) => s.updateLayers);
  return (field: string, label: string, update: (layer: Layer) => Layer) =>
    updateLayers([layer.id], update, label, `${field}:${layer.id}`);
}

function TransformSection({ layer }: { layer: Layer }) {
  const edit = useEdit(layer);
  const isText = layer.type === "text";
  const isGroup = layer.type === "group";
  return (
    <PanelSection title="Position & size">
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="X" value={layer.x} onChange={(x) => edit("x", "Move", (l) => translateLayer(l, x - l.x, 0))} />
        <NumberField label="Y" value={layer.y} onChange={(y) => edit("y", "Move", (l) => translateLayer(l, 0, y - l.y))} />
        <NumberField
          label="W"
          value={layer.width}
          min={1}
          disabled={isGroup}
          onChange={(width) => edit("w", "Resize", (l) => ({ ...l, width }))}
        />
        <NumberField
          label="H"
          value={layer.height}
          min={1}
          disabled={isText || isGroup}
          onChange={(height) => edit("h", "Resize", (l) => ({ ...l, height }))}
        />
        <NumberField
          label="Rotation"
          value={layer.rotation}
          suffix="°"
          disabled={isGroup}
          onChange={(r) => edit("rotation", "Rotate", (l) => rotateAroundCenter(l, ((r % 360) + 360) % 360))}
        />
      </div>
      {isText && <p className="text-xs text-muted-foreground">Text height follows the text.</p>}
      {isGroup && <p className="text-xs text-muted-foreground">Resize or rotate groups with the handles on the canvas.</p>}
      <SliderField
        label="Opacity"
        value={Math.round(layer.opacity * 100)}
        min={0}
        max={100}
        format={(v) => `${v}%`}
        onChange={(v) => edit("opacity", "Opacity", (l) => ({ ...l, opacity: v / 100 }))}
      />
      <BlendModeField layer={layer} />
    </PanelSection>
  );
}

const BLEND_GROUPS: readonly { label: string; modes: readonly BlendMode[] }[] = [
  { label: "Normal", modes: ["normal"] },
  { label: "Darken", modes: ["darken", "multiply", "color-burn"] },
  { label: "Lighten", modes: ["lighten", "screen", "color-dodge"] },
  { label: "Contrast", modes: ["overlay", "soft-light", "hard-light"] },
  { label: "Compare", modes: ["difference", "exclusion"] },
  { label: "Color", modes: ["hue", "saturation", "color", "luminosity"] },
];

const blendLabel = (mode: BlendMode) =>
  mode
    .split("-")
    .map((w) => (w[0]?.toUpperCase() ?? "") + w.slice(1))
    .join(" ");

function BlendModeField({ layer }: { layer: Layer }) {
  const edit = useEdit(layer);
  const id = useId();
  return (
    <div className="space-y-1">
      <FieldLabel htmlFor={id}>Blend mode</FieldLabel>
      <select
        id={id}
        value={layer.blendMode}
        onChange={(e) => {
          const parsed = blendModeSchema.safeParse(e.target.value);
          if (parsed.success) edit("blend", "Blend mode", (l) => ({ ...l, blendMode: parsed.data }));
        }}
        className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {BLEND_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.modes.map((mode) => (
              <option key={mode} value={mode}>
                {blendLabel(mode)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

function TextSection({ layer }: { layer: TextLayer }) {
  const edit = useEdit(layer);
  const contentId = useId();
  const fontId = useId();
  const p = layer.props;
  const setProps = (field: keyof TextProps, label: string, props: Partial<TextProps>) =>
    edit(field, label, (l) => (l.type === "text" ? { ...l, props: { ...l.props, ...props } } : l));
  const categories = ["sans-serif", "serif", "display", "handwriting"] as const;
  const known = findFont(p.fontFamily);

  return (
    <PanelSection title="Text">
      <div className="space-y-1">
        <FieldLabel htmlFor={contentId}>Content</FieldLabel>
        <textarea
          id={contentId}
          value={p.content}
          rows={3}
          onChange={(e) => setProps("content", "Edit text", { content: e.target.value })}
          className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      <div className="space-y-1">
        <FieldLabel htmlFor={fontId}>Font</FieldLabel>
        <select
          id={fontId}
          value={p.fontFamily}
          onChange={(e) => setProps("fontFamily", "Font", { fontFamily: e.target.value })}
          className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {!known && <option value={p.fontFamily}>{p.fontFamily}</option>}
          {categories.map((category) => (
            <optgroup key={category} label={category}>
              {GOOGLE_FONTS.filter((f) => f.category === category).map((f) => (
                <option key={f.family} value={f.family}>
                  {f.family}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Size"
          value={p.fontSize}
          min={4}
          max={1000}
          onChange={(fontSize) => setProps("fontSize", "Font size", { fontSize })}
        />
        <ColorField label="Color" value={p.fill} onChange={(fill) => setProps("fill", "Text color", { fill })} />
      </div>
      <div className="flex gap-1">
        <ToggleButton
          label="Bold"
          pressed={p.fontWeight >= 600}
          onClick={() => setProps("fontWeight", "Bold", { fontWeight: p.fontWeight >= 600 ? 400 : 700 })}
        >
          <Bold />
        </ToggleButton>
        <ToggleButton
          label="Italic"
          pressed={p.fontStyle === "italic"}
          onClick={() => setProps("fontStyle", "Italic", { fontStyle: p.fontStyle === "italic" ? "normal" : "italic" })}
        >
          <Italic />
        </ToggleButton>
        <ToggleButton label="Underline" pressed={p.underline} onClick={() => setProps("underline", "Underline", { underline: !p.underline })}>
          <Underline />
        </ToggleButton>
      </div>
      <div className="flex gap-1" role="group" aria-label="Text alignment">
        {(
          [
            ["left", AlignLeft],
            ["center", AlignCenter],
            ["right", AlignRight],
            ["justify", AlignJustify],
          ] as const
        ).map(([align, Icon]) => (
          <ToggleButton
            key={align}
            label={`Align ${align}`}
            pressed={p.textAlign === align}
            onClick={() => setProps("textAlign", "Align", { textAlign: align })}
          >
            <Icon />
          </ToggleButton>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Letter spacing"
          value={p.letterSpacing}
          step={0.5}
          onChange={(letterSpacing) => setProps("letterSpacing", "Letter spacing", { letterSpacing })}
        />
        <NumberField
          label="Line height"
          value={p.lineHeight}
          min={0.5}
          max={5}
          step={0.1}
          precision={2}
          onChange={(lineHeight) => setProps("lineHeight", "Line height", { lineHeight })}
        />
      </div>
    </PanelSection>
  );
}

function ShapeSection({ layer }: { layer: ShapeLayer }) {
  const edit = useEdit(layer);
  const p = layer.props;
  const strokeOnly = isStrokeOnlyShape(p.kind);
  const setProps = (field: string, label: string, props: Partial<ShapeLayer["props"]>) =>
    edit(field, label, (l) => (l.type === "shape" ? { ...l, props: { ...l.props, ...props } } : l));
  const stroke = p.stroke;

  return (
    <PanelSection title={strokeOnly ? "Line" : "Fill & stroke"}>
      {!strokeOnly && <ColorField label="Fill" value={p.fill} onChange={(fill) => setProps("fill", "Fill", { fill })} />}
      {!strokeOnly && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={stroke !== null}
            onChange={(e) =>
              setProps("stroke-on", "Stroke", {
                stroke: e.target.checked ? { color: "#111827", width: Math.max(2, Math.round(layer.width / 50)) } : null,
              })
            }
            className="accent-primary"
          />
          Stroke
        </label>
      )}
      {stroke && (
        <div className="grid grid-cols-2 gap-2">
          <ColorField
            label={strokeOnly ? "Color" : "Stroke color"}
            value={stroke.color}
            onChange={(color) => setProps("stroke-color", "Stroke color", { stroke: { ...stroke, color } })}
          />
          <NumberField
            label={strokeOnly ? "Thickness" : "Stroke width"}
            value={stroke.width}
            min={0}
            max={500}
            onChange={(width) => setProps("stroke-width", "Stroke width", { stroke: { ...stroke, width } })}
          />
        </div>
      )}
      {p.kind === "rect" && (
        <NumberField
          label="Corner radius"
          value={p.radius}
          min={0}
          max={Math.min(layer.width, layer.height) / 2}
          onChange={(radius) => setProps("radius", "Corner radius", { radius })}
        />
      )}
    </PanelSection>
  );
}

function ImageSection({ layer }: { layer: ImageLayer }) {
  const edit = useEdit(layer);
  const [cropping, setCropping] = useState(false);
  const flip = (axis: "flipX" | "flipY") =>
    edit(axis, "Flip", (l) => (l.type === "image" ? { ...l, props: { ...l.props, [axis]: !l.props[axis] } } : l));
  const rotateBy = (deg: number) =>
    useEditorStore
      .getState()
      .updateLayers([layer.id], (l) => rotateAroundCenter(l, (((l.rotation + deg) % 360) + 360) % 360), "Rotate");
  const crop = layer.props.crop;
  return (
    <PanelSection title="Image">
      <p className="text-xs text-muted-foreground">
        {layer.props.naturalWidth} × {layer.props.naturalHeight} px original (never changed)
        {crop && ` · cropped to ${Math.round(crop.width)} × ${Math.round(crop.height)}`}
      </p>
      <div className="grid grid-cols-2 gap-1">
        <Button variant="secondary" size="sm" className="gap-2" onClick={() => setCropping(true)}>
          <CropIcon />
          Crop
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="gap-2"
          onClick={() => useEditorStore.setState({ leftTab: "filters", leftTabSource: "user" })}
        >
          <SlidersVertical />
          Filters
        </Button>
      </div>
      <div className="flex gap-1">
        <ToggleButton label="Rotate left 90°" pressed={false} onClick={() => rotateBy(-90)}>
          <RotateCcwSquare />
        </ToggleButton>
        <ToggleButton label="Rotate right 90°" pressed={false} onClick={() => rotateBy(90)}>
          <RotateCwSquare />
        </ToggleButton>
        <ToggleButton label="Flip horizontal" pressed={layer.props.flipX} onClick={() => flip("flipX")}>
          <FlipHorizontal2 />
        </ToggleButton>
        <ToggleButton label="Flip vertical" pressed={layer.props.flipY} onClick={() => flip("flipY")}>
          <FlipVertical2 />
        </ToggleButton>
      </div>
      {cropping && <CropDialog layer={layer} onClose={() => setCropping(false)} />}
    </PanelSection>
  );
}

export function LayerProperties({ layer }: { layer: Layer }) {
  return (
    <>
      <div className="border-b px-4 py-3">
        <p className="truncate text-sm font-medium" data-testid="selection-summary">
          {layer.name}
        </p>
        <p className="text-xs capitalize text-muted-foreground">{layer.type === "vector-path" ? "vector" : layer.type}</p>
      </div>
      {layer.type === "text" && <TextSection layer={layer} />}
      {layer.type === "shape" && <ShapeSection layer={layer} />}
      {layer.type === "image" && <ImageSection layer={layer} />}
      <TransformSection layer={layer} />
      <ArrangeSection layers={[layer]} />
    </>
  );
}
