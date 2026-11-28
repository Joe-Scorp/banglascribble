// public/js/canvas.js
// High-performance HTML5 Canvas drawing engine with flood fill and smooth syncing

class DrawingCanvas {
  constructor(canvasElement) {
    this.canvas = canvasElement;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

    // Logical dimensions
    this.width = 800;
    this.height = 600;
    this.canvas.width = this.width;
    this.canvas.height = this.height;

    // Tool state
    this.isDrawingEnabled = false;
    this.currentTool = 'brush'; // 'brush' | 'eraser' | 'fill'
    this.currentColor = '#000000';
    this.brushSize = 5;

    // Drawing state
    this.isPointerDown = false;
    this.lastX = 0;
    this.lastY = 0;
    this.strokeCounter = 0;
    this.currentStrokeId = null; // groups every piece of one drag so Undo removes the whole line

    // External event callbacks
    this.onStroke = null;
    this.onClear = null;
    this.onFill = null;

    this.initCanvasBackground();
    this.bindEvents();
  }

  initCanvasBackground() {
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  bindEvents() {
    // Pointer events handle mouse, touch, and stylus uniformly
    this.canvas.addEventListener('pointerdown', this.handlePointerDown.bind(this));
    this.canvas.addEventListener('pointermove', this.handlePointerMove.bind(this));
    window.addEventListener('pointerup', this.handlePointerUp.bind(this));
    this.canvas.addEventListener('pointercancel', this.handlePointerUp.bind(this));

    // Prevent default touch gestures (pinch-zoom/scroll) on canvas
    this.canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    this.canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  }

  // The eraser is thicker than the brush so it is easy to wipe out parts of a drawing
  getStrokeSize() {
    return this.currentTool === 'eraser'
      ? Math.max(this.brushSize * 3, 18)
      : this.brushSize;
  }

  getPointerPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  }

  handlePointerDown(e) {
    if (!this.isDrawingEnabled) return;
    e.preventDefault();

    const { x, y } = this.getPointerPos(e);

    if (this.currentTool === 'fill') {
      this.floodFill(Math.round(x), Math.round(y), this.currentColor);
      if (this.onFill) {
        this.onFill({ x: Math.round(x), y: Math.round(y), color: this.currentColor });
      }
      return;
    }

    this.isPointerDown = true;
    this.lastX = x;
    this.lastY = y;
    this.strokeCounter++;
    this.currentStrokeId = Date.now().toString(36) + '-' + this.strokeCounter;

    // Draw single dot for click/tap
    const strokeData = {
      fromX: x,
      fromY: y,
      toX: x + 0.1,
      toY: y + 0.1,
      strokeId: this.currentStrokeId,
      color: this.currentTool === 'eraser' ? '#ffffff' : this.currentColor,
      size: this.getStrokeSize(),
      isEraser: this.currentTool === 'eraser'
    };

    this.drawSegment(strokeData);
    if (this.onStroke) this.onStroke(strokeData);
  }

  handlePointerMove(e) {
    if (!this.isDrawingEnabled || !this.isPointerDown) return;
    e.preventDefault();

    const { x, y } = this.getPointerPos(e);

    const strokeData = {
      fromX: this.lastX,
      fromY: this.lastY,
      toX: x,
      toY: y,
      strokeId: this.currentStrokeId,
      color: this.currentTool === 'eraser' ? '#ffffff' : this.currentColor,
      size: this.getStrokeSize(),
      isEraser: this.currentTool === 'eraser'
    };

    this.drawSegment(strokeData);
    if (this.onStroke) this.onStroke(strokeData);

    this.lastX = x;
    this.lastY = y;
  }

  handlePointerUp() {
    this.isPointerDown = false;
  }

  drawSegment({ fromX, fromY, toX, toY, color, size }) {
    this.ctx.beginPath();
    this.ctx.moveTo(fromX, fromY);
    this.ctx.lineTo(toX, toY);
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = size;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
    this.ctx.stroke();
    this.ctx.closePath();
  }

  clear() {
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  // Fast scanline/queue-based flood fill
  floodFill(startX, startY, fillHex) {
    if (startX < 0 || startX >= this.width || startY < 0 || startY >= this.height) return;

    const imgData = this.ctx.getImageData(0, 0, this.width, this.height);
    const data32 = new Uint32Array(imgData.data.buffer);

    // Convert hex color to 32-bit integer (ABGR format on little-endian)
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = 1;
    tempCanvas.height = 1;
    const tempCtx = tempCanvas.getContext('2d');
    tempCtx.fillStyle = fillHex;
    tempCtx.fillRect(0, 0, 1, 1);
    const fillPixel = new Uint32Array(tempCtx.getImageData(0, 0, 1, 1).data.buffer)[0];

    const startIndex = startY * this.width + startX;
    const targetPixel = data32[startIndex];

    if (targetPixel === fillPixel) return;

    // Tolerance check function
    const matchesTarget = (index) => {
      const p = data32[index];
      if (p === targetPixel) return true;
      // Allow slight color difference for anti-aliasing edges
      const rDiff = Math.abs((p & 0xFF) - (targetPixel & 0xFF));
      const gDiff = Math.abs(((p >> 8) & 0xFF) - ((targetPixel >> 8) & 0xFF));
      const bDiff = Math.abs(((p >> 16) & 0xFF) - ((targetPixel >> 16) & 0xFF));
      return (rDiff + gDiff + bDiff) < 30;
    };

    const pixelStack = [[startX, startY]];
    const w = this.width;
    const h = this.height;

    while (pixelStack.length > 0) {
      const [curX, curY] = pixelStack.pop();
      let y1 = curY;

      while (y1 >= 0 && matchesTarget(y1 * w + curX)) {
        y1--;
      }
      y1++;

      let spanLeft = false;
      let spanRight = false;

      while (y1 < h && matchesTarget(y1 * w + curX)) {
        const idx = y1 * w + curX;
        data32[idx] = fillPixel;

        if (curX > 0) {
          if (matchesTarget(idx - 1)) {
            if (!spanLeft) {
              pixelStack.push([curX - 1, y1]);
              spanLeft = true;
            }
          } else if (spanLeft) {
            spanLeft = false;
          }
        }

        if (curX < w - 1) {
          if (matchesTarget(idx + 1)) {
            if (!spanRight) {
              pixelStack.push([curX + 1, y1]);
              spanRight = true;
            }
          } else if (spanRight) {
            spanRight = false;
          }
        }

        y1++;
      }
    }

    this.ctx.putImageData(imgData, 0, 0);
  }

  // Replay draw history for new joiner or undo
  replayHistory(history) {
    this.clear();
    if (!Array.isArray(history)) return;

    for (const item of history) {
      if (item.type === 'clear') {
        this.clear();
      } else if (item.type === 'fill') {
        this.floodFill(item.x, item.y, item.color);
      } else if (item.fromX !== undefined) {
        this.drawSegment(item);
      }
    }
  }
}

window.DrawingCanvas = DrawingCanvas;
