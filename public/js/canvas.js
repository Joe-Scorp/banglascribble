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

    // Zoom and touch state
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    this.pointers = new Map();
    this.gesture = null;
    this.pendingTimer = null;
    this.pendingPos = null;
    this.onZoomChange = null;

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
    window.addEventListener('pointercancel', this.handlePointerUp.bind(this));

    // Prevent default touch gestures (browser pinch-zoom/scroll) on canvas: we do our own zoom
    this.canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    this.canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  }

  // The eraser is thicker than the brush so it is easy to wipe out parts of a drawing
  getStrokeSize() {
    return this.currentTool === 'eraser'
      ? Math.max(this.brushSize * 3, 18)
      : this.brushSize;
  }

  // getBoundingClientRect already includes the zoom, so drawing stays exact while zoomed in
  getPointerPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  }

  // ---------- Pinch zoom (touch screens only) ----------
  get clip() {
    return this.canvas.parentElement;
  }

  applyZoom() {
    if (this.scale <= 1.001) {
      this.scale = 1; this.tx = 0; this.ty = 0;
      this.canvas.style.transform = '';
    } else {
      this.canvas.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})`;
    }
    if (this.onZoomChange) this.onZoomChange(this.scale > 1);
  }

  resetZoom() {
    this.gesture = null;
    this.scale = 1; this.tx = 0; this.ty = 0;
    this.applyZoom();
  }

  // Zoom in around the middle of the picture (button for people who do not pinch)
  zoomIn(scale = 2) {
    const w = this.clip.clientWidth;
    const h = this.clip.clientHeight;
    this.scale = scale;
    this.tx = (w - w * scale) / 2;
    this.ty = (h - h * scale) / 2;
    this.applyZoom();
  }

  startGesture() {
    const pts = Array.from(this.pointers.values());
    const r = this.clip.getBoundingClientRect();
    const mx = (pts[0].x + pts[1].x) / 2 - r.left;
    const my = (pts[0].y + pts[1].y) / 2 - r.top;
    this.gesture = {
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
      scale: this.scale,
      // the spot of the picture that is under the fingers right now
      px: (mx - this.tx) / this.scale,
      py: (my - this.ty) / this.scale
    };
  }

  updateGesture() {
    const pts = Array.from(this.pointers.values());
    if (!this.gesture || pts.length < 2) return;
    const r = this.clip.getBoundingClientRect();
    const mx = (pts[0].x + pts[1].x) / 2 - r.left;
    const my = (pts[0].y + pts[1].y) / 2 - r.top;
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);

    const scale = Math.min(4, Math.max(1, this.gesture.scale * dist / this.gesture.dist));
    const w = this.clip.clientWidth;
    const h = this.clip.clientHeight;
    this.scale = scale;
    // keep the picture covering the whole box (no empty edges)
    this.tx = Math.min(0, Math.max(w - w * scale, mx - this.gesture.px * scale));
    this.ty = Math.min(0, Math.max(h - h * scale, my - this.gesture.py * scale));
    this.applyZoom();
  }

  // ---------- Drawing ----------
  endStroke() {
    this.isPointerDown = false;
  }

  cancelPending() {
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.pendingPos = null;
  }

  // A finger touch waits a moment: if a second finger arrives it is a zoom, not a dot
  flushPending() {
    if (!this.pendingPos) return;
    const pos = this.pendingPos;
    this.cancelPending();
    this.beginAt(pos.x, pos.y);
  }

  beginAt(x, y) {
    if (!this.isDrawingEnabled) return;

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

  handlePointerDown(e) {
    const isTouch = e.pointerType === 'touch';

    if (isTouch) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        // second finger: stop drawing, start zooming
        this.cancelPending();
        this.endStroke();
        this.startGesture();
        return;
      }
      if (this.pointers.size > 2 || this.gesture) return;
    }

    if (!this.isDrawingEnabled) return;
    e.preventDefault();

    const { x, y } = this.getPointerPos(e);
    if (isTouch) {
      this.pendingPos = { x, y };
      this.pendingTimer = setTimeout(() => this.flushPending(), 60);
    } else {
      this.beginAt(x, y);
    }
  }

  handlePointerMove(e) {
    if (e.pointerType === 'touch' && this.pointers.has(e.pointerId)) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.gesture && this.pointers.size >= 2) {
        e.preventDefault();
        this.updateGesture();
        return;
      }
    }
    if (this.gesture) return;

    // Finger started moving before the short wait ended: start the line now
    if (this.pendingPos) this.flushPending();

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

  handlePointerUp(e) {
    if (e && e.pointerType === 'touch') {
      this.pointers.delete(e.pointerId);
      if (this.gesture && this.pointers.size < 2) this.gesture = null;
    }
    // A quick tap: the short wait had not ended yet, so draw the dot now
    if (this.pendingPos) this.flushPending();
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
