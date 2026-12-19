(() => {
  "use strict";

  const photoInput = document.getElementById("photoInput");
  const pasteBtn = document.getElementById("pasteBtn");
  const resetHatBtn = document.getElementById("resetHatBtn");
  const flipHatBtn = document.getElementById("flipHatBtn");
  const cropBtn = document.getElementById("cropBtn");
  const downloadBtn = document.getElementById("downloadBtn");
  const mainToolbar = document.getElementById("mainToolbar");
  const cropToolbar = document.getElementById("cropToolbar");
  const cropSquare = document.getElementById("cropSquare");
  const cropFullBtn = document.getElementById("cropFullBtn");
  const cropCancelBtn = document.getElementById("cropCancelBtn");
  const cropApplyBtn = document.getElementById("cropApplyBtn");
  const previews = document.getElementById("previews");
  const previewCanvases = Array.from(previews.querySelectorAll("canvas")); // largest first
  const cropDownloadBtn = document.getElementById("cropDownloadBtn");
  const hatHint = document.getElementById("hatHint");
  const cropHint = document.getElementById("cropHint");
  const placeholder = document.getElementById("placeholder");
  const canvasWrap = document.getElementById("canvasWrap");
  const canvasStack = document.getElementById("canvasStack");
  const baseCanvas = document.getElementById("baseCanvas");
  const overlayCanvas = document.getElementById("overlayCanvas");
  const baseCtx = baseCanvas.getContext("2d");
  const overlayCtx = overlayCanvas.getContext("2d");

  const HANDLE_RADIUS = 14;
  const ROTATE_RING_GAP = 18; // extra hit-radius beyond a corner handle that triggers rotate instead of resize
  const MIN_SIZE = 24;
  const DEFAULT_FILENAME = "santa-hat-pfp.png";

  const hatImage = new Image();
  hatImage.src = "santahat.png";

  let photoImage = null;
  // the hat and crop are both in full-photo coordinates, so changing the crop never moves the hat
  let hat = null; // { cx, cy, w, h, angle, flip }
  let crop = null; // { x, y, w, h } region that is shown and downloaded
  let cropDraft = null; // the crop being edited; non-null only while in crop mode

  const CORNER_MULT = {
    tl: { x: -1, y: -1 },
    tr: { x: 1, y: -1 },
    br: { x: 1, y: 1 },
    bl: { x: -1, y: 1 },
  };
  const OPPOSITE = { tl: "br", tr: "bl", br: "tl", bl: "tr" };
  const CORNER_SIGN = {
    br: { x: 1, y: 1 },
    tl: { x: -1, y: -1 },
    tr: { x: 1, y: -1 },
    bl: { x: -1, y: 1 },
  };

  function rotatePoint(x, y, angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return { x: x * cos - y * sin, y: x * sin + y * cos };
  }

  function inverseRotatePoint(x, y, angle) {
    return rotatePoint(x, y, -angle);
  }

  function getCorner(h, name) {
    const mult = CORNER_MULT[name];
    const local = { x: (mult.x * h.w) / 2, y: (mult.y * h.h) / 2 };
    const rotated = rotatePoint(local.x, local.y, h.angle);
    return { x: h.cx + rotated.x, y: h.cy + rotated.y };
  }

  function getAllCorners(h) {
    return {
      tl: getCorner(h, "tl"),
      tr: getCorner(h, "tr"),
      br: getCorner(h, "br"),
      bl: getCorner(h, "bl"),
    };
  }

  function pointInHat(px, py, h) {
    const dx = px - h.cx;
    const dy = py - h.cy;
    const local = inverseRotatePoint(dx, dy, h.angle);
    return Math.abs(local.x) <= h.w / 2 && Math.abs(local.y) <= h.h / 2;
  }

  function fullPhotoRect() {
    return { x: 0, y: 0, w: photoImage.naturalWidth, h: photoImage.naturalHeight };
  }

  // the part of the photo the canvases currently show
  function currentView() {
    return cropDraft ? fullPhotoRect() : crop;
  }

  function drawBase() {
    baseCtx.clearRect(0, 0, baseCanvas.width, baseCanvas.height);
    if (!photoImage) return;
    const view = currentView();
    baseCtx.save();
    baseCtx.translate(-view.x, -view.y);
    baseCtx.drawImage(photoImage, 0, 0);
    if (hat && hatImage.complete) {
      baseCtx.save();
      baseCtx.translate(hat.cx, hat.cy);
      baseCtx.rotate(hat.angle);
      baseCtx.scale(hat.flip ? -1 : 1, 1);
      baseCtx.drawImage(hatImage, -hat.w / 2, -hat.h / 2, hat.w, hat.h);
      baseCtx.restore();
    }
    baseCtx.restore();
  }

  function drawOverlay() {
    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    if (!hat) return;
    if (cropDraft) {
      drawCropOverlay();
      return;
    }

    const view = currentView();
    const corners = getAllCorners(hat);

    // scale visual sizes relative to canvas internal resolution so they
    // stay a sensible on-screen size regardless of photo resolution
    const displayScale = overlayCanvas.width / overlayCanvas.getBoundingClientRect().width || 1;
    const lineWidth = 2 * displayScale;
    const handleR = HANDLE_RADIUS * displayScale;
    const rotateR = (HANDLE_RADIUS + ROTATE_RING_GAP) * displayScale;

    overlayCtx.save();
    overlayCtx.translate(-view.x, -view.y);
    overlayCtx.strokeStyle = "#ff5252";
    overlayCtx.lineWidth = lineWidth;
    overlayCtx.setLineDash([6 * displayScale, 4 * displayScale]);
    overlayCtx.beginPath();
    overlayCtx.moveTo(corners.tl.x, corners.tl.y);
    overlayCtx.lineTo(corners.tr.x, corners.tr.y);
    overlayCtx.lineTo(corners.br.x, corners.br.y);
    overlayCtx.lineTo(corners.bl.x, corners.bl.y);
    overlayCtx.closePath();
    overlayCtx.stroke();
    overlayCtx.setLineDash([]);

    // faint rotate-zone ring around each corner, hints the outer drag area rotates
    overlayCtx.globalAlpha = 0.55;
    overlayCtx.strokeStyle = "#4caf50";
    overlayCtx.lineWidth = lineWidth * 0.75;
    for (const name of ["tl", "tr", "br", "bl"]) {
      const c = corners[name];
      overlayCtx.beginPath();
      overlayCtx.arc(c.x, c.y, rotateR, 0, Math.PI * 2);
      overlayCtx.stroke();
    }
    overlayCtx.globalAlpha = 1;

    // corner resize handles
    overlayCtx.fillStyle = "#ffffff";
    overlayCtx.strokeStyle = "#ff5252";
    overlayCtx.lineWidth = lineWidth;
    for (const name of ["tl", "tr", "br", "bl"]) {
      const c = corners[name];
      overlayCtx.beginPath();
      overlayCtx.arc(c.x, c.y, handleR, 0, Math.PI * 2);
      overlayCtx.fill();
      overlayCtx.stroke();
    }

    overlayCtx.restore();
  }

  function getCropCorners(r) {
    return {
      tl: { x: r.x, y: r.y },
      tr: { x: r.x + r.w, y: r.y },
      br: { x: r.x + r.w, y: r.y + r.h },
      bl: { x: r.x, y: r.y + r.h },
    };
  }

  function drawCropOverlay() {
    const r = cropDraft;
    const displayScale = overlayCanvas.width / overlayCanvas.getBoundingClientRect().width || 1;

    overlayCtx.save();
    overlayCtx.fillStyle = "rgba(0, 0, 0, 0.6)";
    overlayCtx.fillRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    overlayCtx.clearRect(r.x, r.y, r.w, r.h);

    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const radius = Math.min(r.w, r.h) / 2;

    // lightly dim what is saved but hidden by a round avatar
    overlayCtx.fillStyle = "rgba(0, 0, 0, 0.35)";
    overlayCtx.beginPath();
    overlayCtx.rect(r.x, r.y, r.w, r.h);
    overlayCtx.arc(cx, cy, radius, 0, Math.PI * 2);
    overlayCtx.fill("evenodd");

    // guide lines: avatar circle and center lines
    overlayCtx.lineWidth = 1.5 * displayScale;
    overlayCtx.setLineDash([8 * displayScale, 6 * displayScale]);
    overlayCtx.strokeStyle = "#ffffff";
    overlayCtx.beginPath();
    overlayCtx.arc(cx, cy, radius, 0, Math.PI * 2);
    overlayCtx.stroke();
    overlayCtx.strokeStyle = "rgba(255, 235, 59, 0.8)";
    overlayCtx.beginPath();
    overlayCtx.moveTo(cx, r.y);
    overlayCtx.lineTo(cx, r.y + r.h);
    overlayCtx.moveTo(r.x, cy);
    overlayCtx.lineTo(r.x + r.w, cy);
    overlayCtx.stroke();
    overlayCtx.setLineDash([]);

    overlayCtx.strokeStyle = "#ffffff";
    overlayCtx.lineWidth = 2 * displayScale;
    overlayCtx.strokeRect(r.x, r.y, r.w, r.h);

    overlayCtx.fillStyle = "#ffffff";
    overlayCtx.strokeStyle = "#ff5252";
    for (const c of Object.values(getCropCorners(r))) {
      overlayCtx.beginPath();
      overlayCtx.arc(c.x, c.y, HANDLE_RADIUS * displayScale, 0, Math.PI * 2);
      overlayCtx.fill();
      overlayCtx.stroke();
    }
    overlayCtx.restore();
  }

  // Discord avatars are round, so show the centered square of whatever would be downloaded
  function drawPreviews() {
    if (!photoImage) return;
    const view = currentView();
    const square = centeredSquare(cropDraft || crop);
    let source = baseCanvas;
    let sx = square.x - view.x;
    let sy = square.y - view.y;
    let sourceSize = square.w;

    for (const canvas of previewCanvases) {
      const cssSize = Number(canvas.dataset.size);
      const size = Math.round(cssSize * (window.devicePixelRatio || 1));
      canvas.width = size; // also clears the canvas
      canvas.height = size;
      canvas.style.width = canvas.style.height = `${cssSize}px`;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, sx, sy, sourceSize, sourceSize, 0, 0, size, size);

      if (source === baseCanvas) {
        // shrink the smaller ones from the largest preview, so big photos stay fast to drag on
        source = canvas;
        sx = sy = 0;
        sourceSize = size;
      }
    }
  }

  function render() {
    drawBase();
    drawOverlay();
    drawPreviews();
  }

  // resize the canvases to the current view, then redraw
  function refreshView() {
    const view = currentView();
    setupCanvasSize(view.w, view.h);
    render();
  }

  function setupCanvasSize(width, height) {
    baseCanvas.width = width;
    baseCanvas.height = height;
    overlayCanvas.width = width;
    overlayCanvas.height = height;
  }

  function makeDefaultHat(area) {
    const hatAspect = hatImage.naturalWidth / hatImage.naturalHeight || 1;
    const w = area.w * 0.42;
    const h = w / hatAspect;
    return {
      cx: area.x + area.w * 0.42,
      cy: area.y + h * 0.55,
      w,
      h,
      angle: -0.18,
      flip: false,
    };
  }

  function loadPhoto(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const start = () => {
          pointerUp();
          photoImage = img;
          crop = fullPhotoRect();
          hat = makeDefaultHat(crop);
          placeholder.hidden = true;
          canvasStack.hidden = false;
          previews.hidden = false;
          resetHatBtn.disabled = false;
          flipHatBtn.disabled = false;
          cropBtn.disabled = false;
          downloadBtn.disabled = false;
          setCropDraft(null);
        };

        if (hatImage.complete && hatImage.naturalWidth) {
          start();
        } else {
          hatImage.onload = start;
        }
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  photoInput.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) loadPhoto(file);
  });

  pasteBtn.addEventListener("click", async () => {
    if (!navigator.clipboard || !navigator.clipboard.read) {
      alert("Your browser doesn't support reading images from the clipboard. Try pasting with Ctrl+V / Cmd+V instead, or use Upload Photo.");
      return;
    }
    try {
      const clipboardItems = await navigator.clipboard.read();
      let imageBlob = null;
      for (const item of clipboardItems) {
        const imageType = item.types.find((type) => type.startsWith("image/"));
        if (imageType) {
          imageBlob = await item.getType(imageType);
          break;
        }
      }
      if (!imageBlob) {
        alert("No image found on the clipboard. Copy an image first, then try again.");
        return;
      }
      loadPhoto(imageBlob);
    } catch (err) {
      alert("Couldn't read the clipboard. Your browser may need permission — check for a prompt, or try Ctrl+V / Cmd+V instead.");
    }
  });

  window.addEventListener("paste", (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          loadPhoto(file);
        }
        break;
      }
    }
  });

  let dragDepth = 0;
  ["dragenter", "dragover"].forEach((eventName) => {
    canvasWrap.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (eventName === "dragenter") dragDepth++;
      canvasWrap.classList.add("drag-over");
    });
  });
  canvasWrap.addEventListener("dragleave", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) canvasWrap.classList.remove("drag-over");
  });
  canvasWrap.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth = 0;
    canvasWrap.classList.remove("drag-over");
    const file = e.dataTransfer && Array.from(e.dataTransfer.files || []).find((f) => f.type.startsWith("image/"));
    if (file) loadPhoto(file);
  });

  // prevent the browser from navigating to/opening a dropped file anywhere else on the page
  ["dragover", "drop"].forEach((eventName) => {
    window.addEventListener(eventName, (e) => e.preventDefault());
  });

  resetHatBtn.addEventListener("click", () => {
    if (!photoImage) return;
    hat = makeDefaultHat(crop);
    render();
  });

  flipHatBtn.addEventListener("click", () => {
    if (!hat) return;
    hat.flip = !hat.flip;
    render();
  });

  // ---- Crop mode ----

  // pass a rect to enter (or update) crop mode, or null to leave it
  function setCropDraft(rect) {
    cropDraft = rect;
    mainToolbar.hidden = !!rect;
    cropToolbar.hidden = !rect;
    hatHint.hidden = !!rect;
    cropHint.hidden = !rect;
    canvasWrap.style.cursor = "default";
    refreshView();
  }

  function centeredSquare(r) {
    const size = Math.min(r.w, r.h);
    return { x: r.x + (r.w - size) / 2, y: r.y + (r.h - size) / 2, w: size, h: size };
  }

  cropBtn.addEventListener("click", () => {
    if (!photoImage) return;
    setCropDraft(cropSquare.checked ? centeredSquare(crop) : { ...crop });
  });

  cropSquare.addEventListener("change", () => {
    if (cropDraft && cropSquare.checked) setCropDraft(centeredSquare(cropDraft));
  });

  cropFullBtn.addEventListener("click", () => {
    const full = fullPhotoRect();
    if (full.w !== full.h) cropSquare.checked = false;
    setCropDraft(full);
  });

  cropCancelBtn.addEventListener("click", () => setCropDraft(null));

  // snap to whole pixels so the cropped photo stays sharp
  function snapToPixels(r) {
    const full = fullPhotoRect();
    const w = Math.max(1, Math.round(r.w));
    const h = Math.max(1, Math.round(r.h));
    return {
      x: Math.min(Math.round(r.x), full.w - w),
      y: Math.min(Math.round(r.y), full.h - h),
      w,
      h,
    };
  }

  cropApplyBtn.addEventListener("click", () => {
    crop = snapToPixels(cropDraft);
    setCropDraft(null);
  });

  // ---- Download ----

  function downloadWithPrompt(blob) {
    const answer = prompt("Save image as:", DEFAULT_FILENAME);
    if (answer === null) return;
    let name = answer.trim() || DEFAULT_FILENAME;
    if (!/\.png$/i.test(name)) name += ".png";
    const link = document.createElement("a");
    link.download = name;
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  // the image to save; while cropping, that's whatever is inside the crop box right now
  function getOutputCanvas() {
    if (!cropDraft) return baseCanvas;
    const { x, y, w, h } = snapToPixels(cropDraft);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(baseCanvas, x, y, w, h, 0, 0, w, h);
    return canvas;
  }

  async function saveImage() {
    // start encoding now, but open the dialog right away: browsers only allow it just after a click
    const blobPromise = new Promise((resolve) => getOutputCanvas().toBlob(resolve, "image/png"));

    let fileHandle = null;
    if (window.showSaveFilePicker) {
      try {
        fileHandle = await window.showSaveFilePicker({
          suggestedName: DEFAULT_FILENAME,
          types: [{ description: "PNG image", accept: { "image/png": [".png"] } }],
        });
      } catch (err) {
        if (err.name === "AbortError") return; // user cancelled the dialog
        // otherwise the dialog isn't allowed here, so ask for a name instead
      }
    }

    const blob = await blobPromise;
    if (!blob) throw new Error("Could not encode the image");
    if (!fileHandle) {
      downloadWithPrompt(blob);
      return;
    }
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
  }

  async function handleDownload() {
    if (!photoImage) return;
    downloadBtn.disabled = cropDownloadBtn.disabled = true; // the image must not be saved twice at once
    try {
      await saveImage();
    } catch (err) {
      console.error(err);
      alert("Couldn't save the image. Please try again.");
    } finally {
      downloadBtn.disabled = cropDownloadBtn.disabled = false;
    }
  }

  downloadBtn.addEventListener("click", handleDownload);
  cropDownloadBtn.addEventListener("click", handleDownload);

  // ---- Pointer interaction ----

  let dragMode = null; // "move" | "resize" | "rotate" | "crop-move" | "crop-resize"
  let dragHandle = null;
  let dragStart = null; // { x, y } canvas coords at gesture start
  let hatStart = null; // snapshot of hat at gesture start
  let cropStart = null; // snapshot of cropDraft at gesture start
  let resizeAnchor = null; // { x, y } fixed canvas point during resize
  let resizeOppositeName = null;
  let rotateStartAngle = null; // pointer angle (from hat center) at gesture start

  // pointer position in full-photo coordinates
  function canvasCoordsFromEvent(evt) {
    const view = currentView();
    const rect = overlayCanvas.getBoundingClientRect();
    const point = evt.touches && evt.touches.length ? evt.touches[0] : evt;
    const scaleX = overlayCanvas.width / rect.width;
    const scaleY = overlayCanvas.height / rect.height;
    return {
      x: view.x + (point.clientX - rect.left) * scaleX,
      y: view.y + (point.clientY - rect.top) * scaleY,
    };
  }

  function hitTestCrop(px, py) {
    const rect = overlayCanvas.getBoundingClientRect();
    const radius = (HANDLE_RADIUS + 10) * (overlayCanvas.width / rect.width || 1);
    // nearest corner wins, so a small box can still be resized from any corner
    let best = null;
    let bestDistance = radius;
    for (const [name, c] of Object.entries(getCropCorners(cropDraft))) {
      const distance = Math.hypot(px - c.x, py - c.y);
      if (distance <= bestDistance) {
        best = { type: "crop-resize", corner: name };
        bestDistance = distance;
      }
    }
    if (best) return best;
    const r = cropDraft;
    const inside = px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
    return inside ? { type: "crop-move" } : null;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function moveCrop(x, y) {
    const full = fullPhotoRect();
    cropDraft.x = clamp(cropStart.x + (x - dragStart.x), 0, full.w - cropStart.w);
    cropDraft.y = clamp(cropStart.y + (y - dragStart.y), 0, full.h - cropStart.h);
  }

  function resizeCrop(x, y) {
    const full = fullPhotoRect();
    const sign = CORNER_SIGN[dragHandle];
    const anchor = resizeAnchor;
    // room between the fixed corner and the photo's edge
    const maxW = sign.x > 0 ? full.w - anchor.x : anchor.x;
    const maxH = sign.y > 0 ? full.h - anchor.y : anchor.y;
    let w = (x - anchor.x) * sign.x;
    let h = (y - anchor.y) * sign.y;
    if (cropSquare.checked) {
      const max = Math.min(maxW, maxH);
      w = h = clamp(Math.max(w, h), Math.min(MIN_SIZE, max), max);
    } else {
      w = clamp(w, Math.min(MIN_SIZE, maxW), maxW);
      h = clamp(h, Math.min(MIN_SIZE, maxH), maxH);
    }
    cropDraft = {
      x: sign.x > 0 ? anchor.x : anchor.x - w,
      y: sign.y > 0 ? anchor.y : anchor.y - h,
      w,
      h,
    };
  }

  function hitTestHandle(px, py) {
    if (!hat) return null;
    const rect = overlayCanvas.getBoundingClientRect();
    const scale = overlayCanvas.width / rect.width || 1;
    const resizeR = (HANDLE_RADIUS + 10) * scale;
    const rotateR = (HANDLE_RADIUS + ROTATE_RING_GAP) * scale;

    const corners = getAllCorners(hat);

    // resize takes priority when the pointer is close to the exact corner
    for (const name of ["tl", "tr", "br", "bl"]) {
      const c = corners[name];
      if (Math.hypot(px - c.x, py - c.y) <= resizeR) {
        return { type: "resize", corner: name };
      }
    }

    // slightly further out from any corner rotates instead
    for (const name of ["tl", "tr", "br", "bl"]) {
      const c = corners[name];
      if (Math.hypot(px - c.x, py - c.y) <= rotateR) {
        return { type: "rotate", corner: name };
      }
    }

    return null;
  }

  function pointerDown(evt) {
    if (!hat) return;
    const { x, y } = canvasCoordsFromEvent(evt);

    const handleHit = cropDraft ? hitTestCrop(x, y) : hitTestHandle(x, y);
    dragStart = { x, y };
    hatStart = { ...hat };

    if (cropDraft) {
      dragMode = handleHit ? handleHit.type : null;
      cropStart = { ...cropDraft };
      if (dragMode === "crop-resize") {
        dragHandle = handleHit.corner;
        resizeAnchor = getCropCorners(cropDraft)[OPPOSITE[handleHit.corner]];
      }
    } else if (handleHit && handleHit.type === "rotate") {
      dragMode = "rotate";
      rotateStartAngle = Math.atan2(y - hat.cy, x - hat.cx);
    } else if (handleHit && handleHit.type === "resize") {
      dragMode = "resize";
      dragHandle = handleHit.corner;
      resizeOppositeName = OPPOSITE[handleHit.corner];
      resizeAnchor = getCorner(hat, resizeOppositeName);
    } else if (pointInHat(x, y, hat)) {
      dragMode = "move";
    } else {
      dragMode = null;
    }

    // leave touches on the empty frame alone so the page can still scroll from there
    if (dragMode || evt.target === overlayCanvas) evt.preventDefault();

    if (dragMode) {
      window.addEventListener("mousemove", pointerMove);
      window.addEventListener("mouseup", pointerUp);
      window.addEventListener("touchmove", pointerMove, { passive: false });
      window.addEventListener("touchend", pointerUp);
    }
  }

  function pointerMove(evt) {
    if (!dragMode || !hat) return;
    evt.preventDefault();
    const { x, y } = canvasCoordsFromEvent(evt);

    if (dragMode === "crop-move") {
      moveCrop(x, y);
    } else if (dragMode === "crop-resize") {
      resizeCrop(x, y);
    } else if (dragMode === "move") {
      hat.cx = hatStart.cx + (x - dragStart.x);
      hat.cy = hatStart.cy + (y - dragStart.y);
    } else if (dragMode === "rotate") {
      const currentAngle = Math.atan2(y - hatStart.cy, x - hatStart.cx);
      hat.angle = hatStart.angle + (currentAngle - rotateStartAngle);
    } else if (dragMode === "resize") {
      const dx = x - resizeAnchor.x;
      const dy = y - resizeAnchor.y;
      const local = inverseRotatePoint(dx, dy, hatStart.angle);
      const sign = CORNER_SIGN[dragHandle];
      const rawW = local.x * sign.x;
      const rawH = local.y * sign.y;

      let newW, newH;
      if (evt.shiftKey) {
        // constrain proportions while resizing
        const scale = (rawW / hatStart.w + rawH / hatStart.h) / 2;
        newW = hatStart.w * scale;
        newH = hatStart.h * scale;
      } else {
        // free resize: width and height change independently
        newW = rawW;
        newH = rawH;
      }
      newW = Math.max(MIN_SIZE, newW);
      newH = Math.max(MIN_SIZE, newH);

      const oppositeMult = CORNER_MULT[resizeOppositeName];
      const localOpp = { x: (oppositeMult.x * newW) / 2, y: (oppositeMult.y * newH) / 2 };
      const rotatedOpp = rotatePoint(localOpp.x, localOpp.y, hatStart.angle);

      hat.w = newW;
      hat.h = newH;
      hat.cx = resizeAnchor.x - rotatedOpp.x;
      hat.cy = resizeAnchor.y - rotatedOpp.y;
    }

    render();
  }

  function pointerUp() {
    dragMode = null;
    dragHandle = null;
    window.removeEventListener("mousemove", pointerMove);
    window.removeEventListener("mouseup", pointerUp);
    window.removeEventListener("touchmove", pointerMove);
    window.removeEventListener("touchend", pointerUp);
  }

  // listen on the surrounding frame, not just the canvas, so handles at the photo's edge are easy to grab
  canvasWrap.addEventListener("mousedown", pointerDown);
  canvasWrap.addEventListener("touchstart", pointerDown, { passive: false });

  canvasWrap.addEventListener("mousemove", (evt) => {
    if (dragMode || !hat) return;
    const { x, y } = canvasCoordsFromEvent(evt);
    const hit = cropDraft ? hitTestCrop(x, y) : hitTestHandle(x, y);
    if (hit && hit.type === "rotate") {
      canvasWrap.style.cursor = "grab";
    } else if (hit && (hit.type === "resize" || hit.type === "crop-resize")) {
      canvasWrap.style.cursor = hit.corner === "tl" || hit.corner === "br" ? "nwse-resize" : "nesw-resize";
    } else if (cropDraft ? hit : pointInHat(x, y, hat)) {
      canvasWrap.style.cursor = "move";
    } else {
      canvasWrap.style.cursor = "default";
    }
  });

  window.addEventListener("resize", () => {
    if (hat) render();
  });
})();
