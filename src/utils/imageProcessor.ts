/**
 * Advanced image processing utility for stripping and cleaning logo backgrounds in the browser.
 */

/**
 * Strips the solid white or off-white background from a Base64 image.
 * Uses a border-initiated flood-fill (BFS) to preserve inner white areas (like white shields or open books)
 * while smoothly feathering the edges to make the logo look incredibly crisp assets on dark backgrounds.
 * 
 * @param base64Src The source Base64 image data string.
 * @param tolerance Value between 0 and 255 representing white sensitivity (typically 30-45 works best).
 * @returns A promise that resolves to the transparent-background PNG Base64 data string.
 */
export function removeLogoBackground(base64Src: string, tolerance: number = 40): Promise<string> {
  // If it's already the default SVG (starts with data:image/svg+xml), it is already fully vector and transparent
  if (base64Src.startsWith('data:image/svg+xml')) {
    return Promise.resolve(base64Src);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(base64Src);
          return;
        }
        
        // Draw image initially
        ctx.drawImage(img, 0, 0);
        
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imageData.data;
        const width = imageData.width;
        const height = imageData.height;
        
        // Visited array to track flood-fill traversal
        const visited = new Uint8Array(width * height);
        const queue: number[] = [];
        
        // Definition: target white color threshold (e.g. RGB components all greater than 255 - tolerance)
        const isNearWhite = (idx: number) => {
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const a = data[idx + 3];
          
          if (a < 15) return false; // Already highly transparent
          
          const threshold = 255 - tolerance;
          return r > threshold && g > threshold && b > threshold;
        };
        
        // Initialize border pixels (top/bottom) into the BFS queue
        for (let x = 0; x < width; x++) {
          // Top row
          const idxTop = (0 * width + x) * 4;
          if (isNearWhite(idxTop)) {
            queue.push(x, 0);
            visited[0 * width + x] = 1;
          }
          // Bottom row
          const idxBottom = ((height - 1) * width + x) * 4;
          if (isNearWhite(idxBottom)) {
            queue.push(x, height - 1);
            visited[(height - 1) * width + x] = 1;
          }
        }
        
        // Initialize border pixels (left/right) into the BFS queue
        for (let y = 0; y < height; y++) {
          // Left column
          const idxLeft = (y * width + 0) * 4;
          if (isNearWhite(idxLeft) && !visited[y * width + 0]) {
            queue.push(0, y);
            visited[y * width + 0] = 1;
          }
          // Right column
          const idxRight = (y * width + (width - 1)) * 4;
          if (isNearWhite(idxRight) && !visited[y * width + (width - 1)]) {
            queue.push(width - 1, y);
            visited[y * width + (width - 1)] = 1;
          }
        }
        
        // Run BFS search to clear entire outer bounding boundary of white background
        let head = 0;
        while (head < queue.length) {
          const cx = queue[head++];
          const cy = queue[head++];
          
          const currentIdx = (cy * width + cx) * 4;
          // Set alpha of this outer background pixel to 0 (completely transparent)
          data[currentIdx + 3] = 0;
          
          // Connect 4 directions
          const neighbors = [
            [cx + 1, cy],
            [cx - 1, cy],
            [cx, cy + 1],
            [cx, cy - 1]
          ];
          
          for (const [nx, ny] of neighbors) {
            if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
              const visitIdx = ny * width + nx;
              if (!visited[visitIdx]) {
                const dataIdx = visitIdx * 4;
                if (isNearWhite(dataIdx)) {
                  visited[visitIdx] = 1;
                  queue.push(nx, ny);
                }
              }
            }
          }
        }
        
        // Fine Feathering: Smooth and blend transitional pixels to prevent jagged edge outlines
        for (let y = 1; y < height - 1; y++) {
          for (let x = 1; x < width - 1; x++) {
            const idx = (y * width + x) * 4;
            // If the pixel is opaque, check if it borders any transparent pixel
            if (data[idx + 3] > 15) {
              const leftAlpha = data[(y * width + (x - 1)) * 4 + 3];
              const rightAlpha = data[(y * width + (x + 1)) * 4 + 3];
              const topAlpha = data[((y - 1) * width + x) * 4 + 3];
              const bottomAlpha = data[((y + 1) * width + x) * 4 + 3];
              
              if (leftAlpha < 50 || rightAlpha < 50 || topAlpha < 50 || bottomAlpha < 50) {
                // Determine brightness to scale opacity smoothly
                const r = data[idx];
                const g = data[idx + 1];
                const b = data[idx + 2];
                const brightness = (r + g + b) / 3;
                
                if (brightness > 120) {
                  const factor = (brightness - 120) / 135; // 0.0 to 1.0 based on lightness
                  data[idx + 3] = Math.round(data[idx + 3] * (1 - factor * 0.85)); // Blend seamlessly
                }
              }
            }
          }
        }
        
        ctx.putImageData(imageData, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch (e) {
        console.error("Error removing logo background:", e);
        resolve(base64Src);
      }
    };
    
    img.onerror = () => {
      resolve(base64Src);
    };
    
    img.src = base64Src;
  });
}

export interface StudentPhotoEditOptions {
  zoom?: number;            // Zoom scale factor (e.g. 1.0 is standard)
  offsetX?: number;         // Horizontal offset in pixels
  offsetY?: number;         // Vertical offset in pixels
  whitenIntensity?: number;// Background whitening tolerance (0-100, 0 is disabled, 40-60 is typical)
  autoCenter?: boolean;     // Whether to apply smart face edge detection algorithms
  filter?: string;          // Selected preset filter
}

/**
 * Programmatically computes smart crop bounds of the student's face/body
 * using horizontal/vertical color distance variance relative to corner backgrounds.
 */
function getSmartCropCoords(img: HTMLImageElement): { sx: number; sy: number; sw: number; sh: number } {
  const w = 120;
  const h = 160;
  const targetRatio = 0.75; // 3:4 aspect ratio

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    // Graceful fallback
    return getDefaultCropCoords(img, targetRatio);
  }

  try {
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    // Sample the corners to detect the average background color
    const corners = [
      [2, 2], [w - 3, 2], [5, 10], [w - 6, 10]
    ];
    let bgR = 0, bgG = 0, bgB = 0;
    corners.forEach(([cx, cy]) => {
      const idx = (cy * w + cx) * 4;
      bgR += data[idx];
      bgG += data[idx + 1];
      bgB += data[idx + 2];
    });
    bgR /= corners.length;
    bgG /= corners.length;
    bgB /= corners.length;

    // Map foreground pixels by calculating RGB Euclidean distance to background estimate
    const devThresh = 40;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    let foreCount = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        const dist = Math.sqrt((r - bgR) ** 2 + (g - bgG) ** 2 + (b - bgB) ** 2);
        if (dist > devThresh) {
          foreCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    // If we have insufficient foreground to extract a clear head silhouette, use standard ratio
    if (foreCount < (w * h * 0.05) || maxX <= minX || maxY <= minY) {
      return getDefaultCropCoords(img, targetRatio);
    }

    const scaleX = img.width / w;
    const scaleY = img.height / h;

    const realMinX = minX * scaleX;
    const realMaxX = maxX * scaleX;
    const realMinY = minY * scaleY;

    const subjectWidth = realMaxX - realMinX;
    const centerX = realMinX + subjectWidth / 2;

    // Frame the passport photo nicely: width should be larger than face itself to capture shoulders (approx 1.85x face)
    let targetWidth = subjectWidth * 1.85;
    if (targetWidth > img.width) targetWidth = img.width;
    let targetHeight = targetWidth / targetRatio;

    if (targetHeight > img.height) {
      targetHeight = img.height;
      targetWidth = targetHeight * targetRatio;
    }

    // Set the top bound. Introduce subtle head-room offset of 18% of crop height for natural centering
    let sx = centerX - targetWidth / 2;
    let sy = realMinY - targetHeight * 0.18;

    // Clamp bounds safely
    if (sx < 0) sx = 0;
    if (sx + targetWidth > img.width) sx = img.width - targetWidth;
    if (sy < 0) sy = 0;
    if (sy + targetHeight > img.height) sy = img.height - targetHeight;

    return { sx, sy, sw: targetWidth, sh: targetHeight };
  } catch (e) {
    console.error("Auto face-detection error, defaulting:", e);
    return getDefaultCropCoords(img, targetRatio);
  }
}

/**
 * Standard aspect ratio crop fallback.
 */
function getDefaultCropCoords(img: HTMLImageElement, targetRatio: number) {
  const srcRatio = img.width / img.height;
  let sw = img.width;
  let sh = img.height;
  let sx = 0;
  let sy = 0;

  if (srcRatio > targetRatio) {
    sw = img.height * targetRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / targetRatio;
    sy = (img.height - sh) * 0.22; // shifted slightly upper to protect faces
  }

  return { sx, sy, sw, sh };
}

/**
 * Automatically whitens the photo background while preserving the student subject.
 * Utilizes a flood-fill from top edges and corners to isolate hair/shoulders,
 * and seamlessly targets light/shadow ranges of back walls.
 */
function applyBackgroundWhitening(canvas: HTMLCanvasElement, tolerance: number): void {
  if (tolerance <= 0) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  // We sample top-left and top-right pixels to estimate the background tone
  const corners = [
    [1, 1], [width - 2, 1], [5, 5], [width - 6, 5]
  ];
  let baseR = 0, baseG = 0, baseB = 0;
  corners.forEach(([cx, cy]) => {
    const idx = (cy * width + cx) * 4;
    baseR += data[idx];
    baseG += data[idx + 1];
    baseB += data[idx + 2];
  });
  baseR /= corners.length;
  baseG /= corners.length;
  baseB /= corners.length;

  const visited = new Uint8Array(width * height);
  const queue: number[] = [];

  const checkColorSimilarity = (idx: number) => {
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];

    // High brightness is always safe to whiten
    if (r > 215 && g > 215 && b > 215) return true;

    // Euclidean distance to sample background tone
    const dist = Math.sqrt((r - baseR) ** 2 + (g - baseG) ** 2 + (b - baseB) ** 2);
    
    // Scale intensity of the tolerance check: 0 to 100 corresponds to raw distance limit of 15 to 110
    const limit = 15 + (tolerance / 100) * 95;
    return dist < limit;
  };

  // Enqueue top row completely and upper 65% of sides (to bypass shoulders/chest)
  for (let x = 0; x < width; x++) {
    const idx = (0 * width + x) * 4;
    if (checkColorSimilarity(idx)) {
      queue.push(x, 0);
      visited[0 * width + x] = 1;
    }
  }

  const upperLimitY = Math.floor(height * 0.65);
  for (let y = 1; y < upperLimitY; y++) {
    // Left border
    const idxL = (y * width + 0) * 4;
    if (checkColorSimilarity(idxL) && !visited[y * width + 0]) {
      queue.push(0, y);
      visited[y * width + 0] = 1;
    }
    // Right border
    const idxR = (y * width + (width - 1)) * 4;
    if (checkColorSimilarity(idxR) && !visited[y * width + (width - 1)]) {
      queue.push(width - 1, y);
      visited[y * width + (width - 1)] = 1;
    }
  }

  // BFS Flood fill
  let head = 0;
  while (head < queue.length) {
    const cx = queue[head++];
    const cy = queue[head++];

    const idx = (cy * width + cx) * 4;
    // Set to perfect white!
    data[idx] = 255;
    data[idx + 1] = 255;
    data[idx + 2] = 255;

    // Enqueue 4 neighbors
    const neighbors = [
      [cx + 1, cy],
      [cx - 1, cy],
      [cx, cy + 1],
      [cx, cy - 1]
    ];

    for (const [nx, ny] of neighbors) {
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        const visitIdx = ny * width + nx;
        if (!visited[visitIdx]) {
          const dataIdx = visitIdx * 4;
          if (checkColorSimilarity(dataIdx)) {
            visited[visitIdx] = 1;
            queue.push(nx, ny);
          }
        }
      }
    }
  }

  // Post-process: Soft bleed-feather to prevent jagged edges between hair contours & white background
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      const isWhite = data[idx] === 255 && data[idx + 1] === 255 && data[idx + 2] === 255;
      
      if (!isWhite) {
        // Look for near-white borders and blend them slightly lighter to feather
        const neighborsWhiteIndices = [
          ((y * width + (x - 1)) * 4),
          ((y * width + (x + 1)) * 4),
          (((y - 1) * width + x) * 4),
          (((y + 1) * width + x) * 4)
        ];
        
        let hasWhitePartner = false;
        for (const nIdx of neighborsWhiteIndices) {
          if (data[nIdx] === 255 && data[nIdx + 1] === 255 && data[nIdx + 2] === 255) {
            hasWhitePartner = true;
            break;
          }
        }

        if (hasWhitePartner) {
          // If close to background, brighten slightly to soften the hair/subject contour transitions
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const dist = Math.sqrt((r - baseR) ** 2 + (g - baseG) ** 2 + (b - baseB) ** 2);
          if (dist < 85) {
            const blendFactor = 0.45; // 45% whitening blend at extreme margins
            data[idx] = Math.round(r * (1 - blendFactor) + 255 * blendFactor);
            data[idx + 1] = Math.round(g * (1 - blendFactor) + 255 * blendFactor);
            data[idx + 2] = Math.round(b * (1 - blendFactor) + 255 * blendFactor);
          }
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Automatic high-performance photo enhancement filter.
 * Analyzes the exposure/lum of the central face region to adjust contrast, brightness, and color saturation,
 * correcting poor passport photo lighting and normalizing image quality to a standard studio level.
 * Features an intelligent skin-softening blemish diffusion pass and multiple premium preset filters.
 */
function applySmartEnhancement(
  ctx: CanvasRenderingContext2D, 
  width: number, 
  height: number,
  filter: string = 'studio'
): void {
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  // --- PASS 1: SMART PORTRAIT SKIN RETOUSE & BLEMISH DIFFUSION ---
  // High-performance bilateral-inspired selective smoothing.
  // Averaging neighboring skin pixels while keeping high-frequency features (hair, eyes, lips, borders) perfectly razor sharp!
  const buffer = new Uint8ClampedArray(data);
  const startY = Math.floor(height * 0.12);
  const endY = Math.floor(height * 0.85);
  const startX = Math.floor(width * 0.12);
  const endX = Math.floor(width * 0.88);

  for (let y = startY; y < endY; y++) {
    for (let x = startX; x < endX; x++) {
      const idx = (y * width + x) * 4;
      if (data[idx + 3] === 0) continue;

      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // Standard human skin color range criteria in RGB space
      const isSkin = r > 65 && g > 45 && b > 35 && 
                     r > g && r > b && 
                     (r - g) > 8 && (r - g) < 45 &&
                     (g - b) > 3;

      if (isSkin) {
        let sumR = r, sumG = g, sumB = b, count = 1;
        const neighbors = [
          [x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]
        ];

        for (const [nx, ny] of neighbors) {
          const nIdx = (ny * width + nx) * 4;
          const nr = buffer[nIdx];
          const ng = buffer[nIdx + 1];
          const nb = buffer[nIdx + 2];

          const nIsSkin = nr > 65 && ng > 45 && nb > 35 && 
                          nr > ng && nr > nb && 
                          (nr - ng) > 8 && (nr - ng) < 45 &&
                          (ng - nb) > 3;

          if (nIsSkin) {
            sumR += nr;
            sumG += ng;
            sumB += nb;
            count++;
          }
        }

        // Apply a gentle blurring blend to retain some real skin details but eliminate blemishes
        const avgR = sumR / count;
        const avgG = sumG / count;
        const avgB = sumB / count;

        data[idx] = Math.round(r * 0.45 + avgR * 0.55);
        data[idx + 1] = Math.round(g * 0.45 + avgG * 0.55);
        data[idx + 2] = Math.round(b * 0.45 + avgB * 0.55);
      }
    }
  }

  // --- PASS 2: COGNITIVE EXPOSURE ANALYSIS & CONTRAST LEVEL CORRECTION ---
  // Track average brightness within the core central region (typically where individual faces sit)
  let totalBrightness = 0;
  let sampleCount = 0;
  
  const faceStartX = Math.floor(width * 0.22);
  const faceEndX = Math.floor(width * 0.78);
  const faceStartY = Math.floor(height * 0.22);
  const faceEndY = Math.floor(height * 0.72);

  for (let y = faceStartY; y < faceEndY; y++) {
    for (let x = faceStartX; x < faceEndX; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];

      if (a > 220) {
        // Human standard luminance weight calculations
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        totalBrightness += lum;
        sampleCount++;
      }
    }
  }

  const avgLum = sampleCount > 0 ? totalBrightness / sampleCount : 128;
  
  // Custom smart auto-exposure parameters
  let brightnessAdjust = 0;
  let contrastAdjust = 1.05; // Gentle crisp contrast boost by default

  if (avgLum < 115) {
    // Under-exposed (dark) photo: dynamically boost exposure and bump contrast to avoid muddy colors
    brightnessAdjust = (130 - avgLum) * 0.48; 
    contrastAdjust = 1.12; 
  } else if (avgLum > 165) {
    // Over-exposed (too bright) photo: decrease overall exposure to capture skin details
    brightnessAdjust = (145 - avgLum) * 0.32;
    contrastAdjust = 0.98;
  } else {
    // Well-balanced exposure: apply studio gloss enhancement
    brightnessAdjust = 8.0; // gentle fill-light
    contrastAdjust = 1.08;
  }

  // Iterate over all pixels to enrich colors and apply contrast/brightness/filter corrections
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;

    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    // 1. Contrast stretch centered around midtone (128) & exposure correction
    r = (r - 128) * contrastAdjust + 128 + brightnessAdjust;
    g = (g - 128) * contrastAdjust + 128 + brightnessAdjust;
    b = (b - 128) * contrastAdjust + 128 + brightnessAdjust;

    // 2. Custom Live Preview Preset Filters
    if (filter === 'vibrant') {
      // Saturation stretch (25% boost) + subtle warm glow
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = gray + (r - gray) * 1.25;
      g = gray + (g - gray) * 1.22;
      b = gray + (b - gray) * 1.18;
    } else if (filter === 'warm') {
      // Enhanced warm reds & yellows, balanced golden studio style
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = gray + (r - gray) * 1.10 + 8; 
      g = gray + (g - gray) * 1.06 + 4; 
      b = gray + (b - gray) * 0.96 - 4; 
    } else if (filter === 'cool') {
      // Professional corporate light-blue cool adjustment
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = gray + (r - gray) * 0.96 - 3;
      g = gray + (g - gray) * 1.02 + 1;
      b = gray + (b - gray) * 1.16 + 8; 
    } else if (filter === 'classic-bw') {
      // Soft high-fidelity black & white portrait filter with rich midtones
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      const bw = (gray - 128) * 1.15 + 128;
      r = bw;
      g = bw;
      b = bw;
    } else if (filter === 'soft-matte') {
      // Lift shadows, cream-ish highlight, lowered overall contrast
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = (r - 128) * 0.92 + 128;
      g = (g - 128) * 0.92 + 128;
      b = (b - 128) * 0.92 + 128;
      if (r < 55) r = r + (55 - r) * 0.25;
      if (g < 55) g = g + (55 - g) * 0.25;
      if (b < 55) b = b + (55 - b) * 0.25;
      r += 5;
      g += 3;
    } else if (filter === 'crisp-high') {
      // Intense, snappy contrast highlights
      r = (r - 128) * 1.20 + 128;
      g = (g - 128) * 1.20 + 128;
      b = (b - 128) * 1.20 + 128;
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = gray + (r - gray) * 1.12;
      g = gray + (g - gray) * 1.12;
      b = gray + (b - gray) * 1.12;
    } else {
      // 'studio' (Default) - 10% saturation boost to clear pale/washed-out phone camera sensors
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = gray + (r - gray) * 1.10;
      g = gray + (g - gray) * 1.10;
      b = gray + (b - gray) * 1.10;
    }

    // 3. Guard clamping bounds
    data[i]     = Math.max(0, Math.min(255, r));
    data[i + 1] = Math.max(0, Math.min(255, g));
    data[i + 2] = Math.max(0, Math.min(255, b));
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Automagically crops, centers, resizes to standard 3:4 passport aspect ratio (300x400),
 * and compresses any student portrait photos uploaded from phones to lightweight JPEGs
 * for incredible performance and local storage efficiency. Supports custom manual overrides.
 */
export function processStudentPhoto(base64Src: string, options?: StudentPhotoEditOptions): Promise<string> {
  const {
    zoom = 1.0,
    offsetX = 0,
    offsetY = 0,
    whitenIntensity = 45,
    autoCenter = true,
    filter = 'studio'
  } = options || {};

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        // Upgraded resolution for extremely crisp and high-resolution passport printing
        const targetWidth = 900;
        const targetHeight = 1200;
        canvas.width = targetWidth;
        canvas.height = targetHeight;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(base64Src);
          return;
        }

        // Fill background initially with pure solid status white
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetWidth, targetHeight);

        // 1. Get base crop bounds (either smart programmatically centered or default 3:4)
        const crop = autoCenter ? getSmartCropCoords(img) : getDefaultCropCoords(img, 0.75);

        // 2. Apply dynamic interactive manuals (zoom + pan offsets)
        // Zoom values scale the cropping box dimensions: zoom in = smaller sw/sh bounds relative to face
        const zoomFactor = Math.max(0.2, Math.min(5.0, zoom));
        const finalSw = crop.sw / zoomFactor;
        const finalSh = crop.sh / zoomFactor;

        // Balance panning offsets based on scaling ratios (subtract offsets for intuitive dragging directions, no rigid clamps)
        const finalSx = crop.sx + (crop.sw - finalSw) / 2 - offsetX * (crop.sw / targetWidth);
        const finalSy = crop.sy + (crop.sh - finalSh) / 2 - offsetY * (crop.sh / targetHeight);

        // Map the sub-rectangle (finalSx, finalSy, finalSw, finalSh) of img onto target bounds allowing unbounded dragging
        const srcLeft = Math.max(0, finalSx);
        const srcTop = Math.max(0, finalSy);
        const srcRight = Math.min(img.width, finalSx + finalSw);
        const srcBottom = Math.min(img.height, finalSy + finalSh);

        if (srcRight > srcLeft && srcBottom > srcTop) {
          const srcVisibleW = srcRight - srcLeft;
          const srcVisibleH = srcBottom - srcTop;

          // Calculate correct destination bounding coordinate mapping
          const destX = ((srcLeft - finalSx) / finalSw) * targetWidth;
          const destY = ((srcTop - finalSy) / finalSh) * targetHeight;
          const destW = (srcVisibleW / finalSw) * targetWidth;
          const destH = (srcVisibleH / finalSh) * targetHeight;

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, srcLeft, srcTop, srcVisibleW, srcVisibleH, destX, destY, destW, destH);
        }

        // Apply automatic studio photo enhancement filter to elevate brightness, contrast, and color quality
        applySmartEnhancement(ctx, targetWidth, targetHeight, filter);

        // 3. Programmatically whiten background
        if (whitenIntensity > 0) {
          applyBackgroundWhitening(canvas, whitenIntensity);
        }

        // Convert to highly optimized studio quality JPEG (0.98 compression quality keeps file high res but robust)
        resolve(canvas.toDataURL('image/jpeg', 0.98));
      } catch (e) {
        console.error("Error processing student passport photo:", e);
        resolve(base64Src);
      }
    };

    img.onerror = () => {
      resolve(base64Src);
    };

    img.src = base64Src;
  });
}


