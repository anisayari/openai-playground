import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

type Point = { x: number; y: number };
type SelectionMode = "select" | "erase";
export type ImageSelectionTool = "brush" | "rectangle";

type BrushOperation = {
  kind: "brush";
  mode: SelectionMode;
  points: Point[];
  width: number;
};

type RectangleOperation = {
  kind: "rectangle";
  mode: SelectionMode;
  start: Point;
  end: Point;
};

type SelectionOperation = BrushOperation | RectangleOperation;

export type ImageEditorHistory = {
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
};

export type ImageEditorHandle = {
  clearMask: () => void;
  getMaskBlob: () => Promise<Blob | null>;
  hasMask: () => boolean;
  redo: () => void;
  undo: () => void;
};

type ImageEditorProps = {
  source: string;
  brushSize: number;
  tool: ImageSelectionTool;
  mode: SelectionMode;
  onHistoryChange?: (history: ImageEditorHistory) => void;
};

function drawBrush(
  context: CanvasRenderingContext2D,
  operation: BrushOperation,
) {
  if (operation.points.length === 0) return;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = operation.width;
  context.beginPath();
  const [first, ...rest] = operation.points;
  context.moveTo(first.x, first.y);
  for (const point of rest) context.lineTo(point.x, point.y);
  if (rest.length === 0) {
    context.lineTo(first.x + 0.01, first.y + 0.01);
  }
  context.stroke();
}

function drawRectangle(
  context: CanvasRenderingContext2D,
  operation: RectangleOperation,
) {
  const left = Math.min(operation.start.x, operation.end.x);
  const top = Math.min(operation.start.y, operation.end.y);
  const width = Math.abs(operation.end.x - operation.start.x);
  const height = Math.abs(operation.end.y - operation.start.y);
  context.fillRect(left, top, width, height);
}

function renderOperations(
  context: CanvasRenderingContext2D,
  operations: SelectionOperation[],
  color: string,
) {
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  for (const operation of operations) {
    context.save();
    context.globalCompositeOperation =
      operation.mode === "erase" ? "destination-out" : "source-over";
    context.fillStyle = color;
    context.strokeStyle = color;
    if (operation.kind === "brush") {
      drawBrush(context, operation);
    } else {
      drawRectangle(context, operation);
    }
    context.restore();
  }
}

// A click with the rectangle tool or erasing an entire selection leaves no
// selected pixels. Read small strips to avoid copying another full canvas.
function containsSelection(context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  for (let y = 0; y < height; y += 64) {
    const { data } = context.getImageData(0, y, width, Math.min(64, height - y));
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 0) return true;
    }
  }
  return false;
}

const ImageEditor = forwardRef<ImageEditorHandle, ImageEditorProps>(
  ({ source, brushSize, tool, mode, onHistoryChange }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [dimensions, setDimensions] = useState({
      source: "",
      width: 1024,
      height: 1024,
    });
    const [operations, setOperations] = useState<SelectionOperation[]>([]);
    const [redoStack, setRedoStack] = useState<SelectionOperation[]>([]);
    const drawingRef = useRef(false);
    const activeIndexRef = useRef<number | null>(null);

    useEffect(() => {
      const image = new Image();
      image.onload = () => {
        setDimensions({
          source,
          width: image.naturalWidth || 1024,
          height: image.naturalHeight || 1024,
        });
        setOperations([]);
        setRedoStack([]);
      };
      image.src = source;
      return () => { image.onload = null; };
    }, [source]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const context = canvas.getContext("2d");
      if (!context) return;
      renderOperations(context, operations, "rgba(185, 242, 39, 0.52)");
    }, [dimensions, operations]);

    useEffect(() => {
      onHistoryChange?.({
        canUndo: operations.length > 0,
        canRedo: redoStack.length > 0,
        hasSelection: operations.some(
          (operation) => operation.mode === "select",
        ),
      });
    }, [onHistoryChange, operations, redoStack]);

    function getPoint(event: React.PointerEvent<HTMLCanvasElement>): Point {
      const canvas = canvasRef.current!;
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((event.clientX - rect.left) / rect.width) * dimensions.width,
        y: ((event.clientY - rect.top) / rect.height) * dimensions.height,
      };
    }

    function beginOperation(event: React.PointerEvent<HTMLCanvasElement>) {
      if (dimensions.source !== source || !event.isPrimary || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drawingRef.current = true;
      const point = getPoint(event);
      const operation: SelectionOperation =
        tool === "rectangle"
          ? {
              kind: "rectangle",
              mode,
              start: point,
              end: point,
            }
          : {
              kind: "brush",
              mode,
              points: [point],
              width:
                (Math.min(dimensions.width, dimensions.height) * brushSize) /
                100,
            };

      setRedoStack([]);
      setOperations((current) => {
        activeIndexRef.current = current.length;
        return [...current, operation];
      });
    }

    function continueOperation(event: React.PointerEvent<HTMLCanvasElement>) {
      if (!event.isPrimary || !drawingRef.current || activeIndexRef.current === null) return;
      const point = getPoint(event);
      setOperations((current) =>
        current.map((operation, index) => {
          if (index !== activeIndexRef.current) return operation;
          if (operation.kind === "brush") {
            return {
              ...operation,
              points: [...operation.points, point],
            };
          }
          return { ...operation, end: point };
        }),
      );
    }

    function endOperation() {
      drawingRef.current = false;
      activeIndexRef.current = null;
    }

    function clearMask() {
      endOperation();
      setOperations([]);
      setRedoStack([]);
    }

    function undo() {
      setOperations((current) => {
        const operation = current.at(-1);
        if (!operation) return current;
        setRedoStack((redo) => [...redo, operation]);
        return current.slice(0, -1);
      });
    }

    function redo() {
      setRedoStack((current) => {
        const operation = current.at(-1);
        if (!operation) return current;
        setOperations((selection) => [...selection, operation]);
        return current.slice(0, -1);
      });
    }

    useImperativeHandle(ref, () => ({
      clearMask,
      hasMask: () =>
        operations.some((operation) => operation.mode === "select"),
      undo,
      redo,
      getMaskBlob: async () => {
        if (dimensions.source !== source) throw new Error("Wait for the source image to load.");
        if (!operations.length) return null;
        const failed = "Could not prepare your selection. No edit was sent.";

        const selection = document.createElement("canvas");
        selection.width = dimensions.width;
        selection.height = dimensions.height;
        const selectionContext = selection.getContext("2d");
        if (!selectionContext) throw new Error(failed);
        renderOperations(selectionContext, operations, "rgba(255, 255, 255, 1)");
        if (!containsSelection(selectionContext)) {
          throw new Error("The selection is empty. Paint an area or clear the selection for a full-image edit.");
        }

        const mask = document.createElement("canvas");
        mask.width = dimensions.width;
        mask.height = dimensions.height;
        const maskContext = mask.getContext("2d");
        if (!maskContext) throw new Error(failed);
        maskContext.fillStyle = "rgba(0, 0, 0, 1)";
        maskContext.fillRect(0, 0, mask.width, mask.height);
        maskContext.globalCompositeOperation = "destination-out";
        maskContext.drawImage(selection, 0, 0);

        return new Promise<Blob>((resolve, reject) =>
          mask.toBlob((blob) => blob?.size ? resolve(blob) : reject(new Error(failed)), "image/png"),
        );
      },
    }));

    return (
      <div
        className="image-editor"
        style={{ aspectRatio: `${dimensions.width} / ${dimensions.height}` }}
      >
        <img src={source} alt="Image to edit" draggable={false} />
        <canvas
          ref={canvasRef}
          width={dimensions.width}
          height={dimensions.height}
          data-tool={tool}
          data-mode={mode}
          onPointerDown={beginOperation}
          onPointerMove={continueOperation}
          onPointerUp={endOperation}
          onPointerCancel={endOperation}
          aria-label={`${mode === "erase" ? "Erase" : "Select"} the area to edit with the ${tool} tool`}
        />
        <div className="editor-hint">
          {mode === "erase"
            ? "Remove areas from the current selection"
            : tool === "rectangle"
              ? "Drag a rectangle over the area to edit"
              : "Paint only the area you want to edit"}
        </div>
      </div>
    );
  },
);

ImageEditor.displayName = "ImageEditor";

export default ImageEditor;
