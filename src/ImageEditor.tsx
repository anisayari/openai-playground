import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

type Point = { x: number; y: number };
type Stroke = { points: Point[]; width: number };

export type ImageEditorHandle = {
  clearMask: () => void;
  getMaskBlob: () => Promise<Blob | null>;
  hasMask: () => boolean;
};

type ImageEditorProps = {
  source: string;
  brushSize: number;
};

function drawStroke(
  context: CanvasRenderingContext2D,
  stroke: Stroke,
  color: string,
) {
  if (stroke.points.length === 0) return;
  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = stroke.width;
  context.strokeStyle = color;
  context.beginPath();
  const [first, ...rest] = stroke.points;
  context.moveTo(first.x, first.y);
  for (const point of rest) context.lineTo(point.x, point.y);
  if (rest.length === 0) {
    context.lineTo(first.x + 0.01, first.y + 0.01);
  }
  context.stroke();
  context.restore();
}

const ImageEditor = forwardRef<ImageEditorHandle, ImageEditorProps>(
  ({ source, brushSize }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [dimensions, setDimensions] = useState({ width: 1024, height: 1024 });
    const [strokes, setStrokes] = useState<Stroke[]>([]);
    const drawingRef = useRef(false);
    const activeStrokeRef = useRef<Stroke | null>(null);

    useEffect(() => {
      const image = new Image();
      image.onload = () => {
        setDimensions({
          width: image.naturalWidth || 1024,
          height: image.naturalHeight || 1024,
        });
        setStrokes([]);
      };
      image.src = source;
    }, [source]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.clearRect(0, 0, canvas.width, canvas.height);
      for (const stroke of strokes) {
        drawStroke(context, stroke, "rgba(185, 242, 39, 0.55)");
      }
    }, [dimensions, strokes]);

    function getPoint(event: React.PointerEvent<HTMLCanvasElement>): Point {
      const canvas = canvasRef.current!;
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((event.clientX - rect.left) / rect.width) * dimensions.width,
        y: ((event.clientY - rect.top) / rect.height) * dimensions.height,
      };
    }

    function beginStroke(event: React.PointerEvent<HTMLCanvasElement>) {
      event.currentTarget.setPointerCapture(event.pointerId);
      drawingRef.current = true;
      const relativeWidth =
        (Math.min(dimensions.width, dimensions.height) * brushSize) / 100;
      activeStrokeRef.current = {
        points: [getPoint(event)],
        width: relativeWidth,
      };
      setStrokes((current) => [...current, activeStrokeRef.current!]);
    }

    function continueStroke(event: React.PointerEvent<HTMLCanvasElement>) {
      if (!drawingRef.current || !activeStrokeRef.current) return;
      activeStrokeRef.current.points.push(getPoint(event));
      setStrokes((current) => [...current]);
    }

    function endStroke() {
      drawingRef.current = false;
      activeStrokeRef.current = null;
    }

    useImperativeHandle(ref, () => ({
      clearMask: () => setStrokes([]),
      hasMask: () => strokes.length > 0,
      getMaskBlob: async () => {
        if (strokes.length === 0) return null;
        const mask = document.createElement("canvas");
        mask.width = dimensions.width;
        mask.height = dimensions.height;
        const context = mask.getContext("2d");
        if (!context) return null;

        context.fillStyle = "rgba(0, 0, 0, 1)";
        context.fillRect(0, 0, mask.width, mask.height);
        context.globalCompositeOperation = "destination-out";
        for (const stroke of strokes) {
          drawStroke(context, stroke, "rgba(0, 0, 0, 1)");
        }

        return new Promise<Blob | null>((resolve) =>
          mask.toBlob(resolve, "image/png"),
        );
      },
    }));

    return (
      <div
        className="image-editor"
        style={{ aspectRatio: `${dimensions.width} / ${dimensions.height}` }}
      >
        <img src={source} alt="Image à modifier" draggable={false} />
        <canvas
          ref={canvasRef}
          width={dimensions.width}
          height={dimensions.height}
          onPointerDown={beginStroke}
          onPointerMove={continueStroke}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
          aria-label="Peindre la zone à modifier"
        />
        <div className="editor-hint">Peignez uniquement la zone à modifier</div>
      </div>
    );
  },
);

ImageEditor.displayName = "ImageEditor";

export default ImageEditor;
