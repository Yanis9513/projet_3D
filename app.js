/* ================================================================
   APP.JS — Custom 3D Flower Pot Generator
   ================================================================
   This file contains ALL the logic for the application:
     A) 2D Canvas Drawing System  (Mohamed)
     B) Surface of Revolution Algorithm  (Yanis)
     C) Three.js Scene Setup  (Rachid)
     D) STL Export
     E) Wiring / Event Handling

   IMPORTANT — PHILOSOPHY:
   The 3D mesh is built ENTIRELY by hand using raw mathematics.
   We do NOT use Three.js built-in shapes (LatheGeometry, etc.).
   Three.js is ONLY used for:
     - Rendering the mesh we built (Scene, Camera, Renderer)
     - Camera controls (OrbitControls)
     - Exporting to STL (STLExporter)
   The goal is to understand HOW a 3D surface is generated from math.
   ================================================================ */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';


/* ================================================================
   SECTION A — 2D CANVAS DRAWING SYSTEM
   ================================================================
   The user draws the right-half silhouette (profile) of the pot
   on an HTML5 <canvas>. We capture the mouse coordinates and store
   them as an array of {x, y} points.

   The canvas is oriented like this:

       (0,0) -------- x →
         |    LEFT   |  RIGHT
         |  (mirror) |  (user draws here)
         |           |
         y           |
         ↓     AXIS (dashed line in the middle)

   The vertical dashed line in the center represents the Y-axis
   (the axis of revolution). The user draws ONLY on the right side.
   ================================================================ */

// --- Get DOM elements ---
const canvas = document.getElementById('drawing-canvas');
const ctx = canvas.getContext('2d');

// The axis of revolution is at the horizontal center of the canvas
const AXIS_X = canvas.width / 2; // = 200 for a 400px wide canvas

// Store ALL drawn strokes. Each stroke is an array of {x, y} points.
// We keep multiple strokes so the user can draw the profile in parts.
let strokes = [];
let currentStroke = null; // The stroke currently being drawn (null if not drawing)
let isDrawing = false;

// --- Smoothed profile points (computed after drawing) ---
// This is the final array of {radius, height} points passed to the 3D algorithm.
let profilePoints = [];

// Scale factor: how many millimeters does 1 canvas pixel represent?
// This determines the real-world size of the exported STL.
// With a 500px tall canvas, at 0.3 mm/px the pot can be up to 150mm (15cm) tall.
const MM_PER_PIXEL = 0.3;


/* ----------------------------------------------------------------
   A.1 — Drawing the canvas background (grid + axis)
   ---------------------------------------------------------------- */
function drawCanvasBackground() {
    // Clear the entire canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // --- Draw a subtle grid ---
    ctx.strokeStyle = '#1a2a3a';
    ctx.lineWidth = 0.5;
    const gridSpacing = 20; // pixels between grid lines

    for (let x = 0; x <= canvas.width; x += gridSpacing) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
        ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += gridSpacing) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
    }

    // --- Draw the axis of revolution (vertical dashed line in the center) ---
    ctx.setLineDash([8, 6]);
    ctx.strokeStyle = '#e94560';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(AXIS_X, 0);
    ctx.lineTo(AXIS_X, canvas.height);
    ctx.stroke();
    ctx.setLineDash([]); // Reset dash pattern

    // Small label at the top
    ctx.fillStyle = '#e94560';
    ctx.font = '11px monospace';
    ctx.fillText('Y-axis', AXIS_X + 4, 14);
    ctx.fillStyle = '#555580';
    ctx.fillText('← mirror', AXIS_X - 60, 14);
    ctx.fillText('draw →', AXIS_X + 50, 14);
}


/* ----------------------------------------------------------------
   A.2 — Redraw all strokes + mirror preview
   ----------------------------------------------------------------
   After each mouse event, we redraw the background and then
   re-draw all saved strokes plus the current in-progress stroke.
   We also draw a mirrored version on the left side of the axis
   so the user can preview the full silhouette shape.
   ---------------------------------------------------------------- */
function redrawCanvas() {
    drawCanvasBackground();

    // Collect all strokes to draw (saved + current in-progress)
    const allStrokes = [...strokes];
    if (currentStroke && currentStroke.length > 0) {
        allStrokes.push(currentStroke);
    }

    for (const stroke of allStrokes) {
        if (stroke.length < 2) continue;

        // --- Draw the RIGHT side (original stroke, what the user drew) ---
        ctx.strokeStyle = '#4fc3f7';
        ctx.lineWidth = 2.5;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(stroke[0].x, stroke[0].y);
        for (let i = 1; i < stroke.length; i++) {
            ctx.lineTo(stroke[i].x, stroke[i].y);
        }
        ctx.stroke();

        // --- Draw the LEFT side (mirrored across the axis) ---
        // Mirror formula: mirrored_x = AXIS_X - (x - AXIS_X) = 2 * AXIS_X - x
        ctx.strokeStyle = 'rgba(79, 195, 247, 0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(2 * AXIS_X - stroke[0].x, stroke[0].y);
        for (let i = 1; i < stroke.length; i++) {
            ctx.lineTo(2 * AXIS_X - stroke[i].x, stroke[i].y);
        }
        ctx.stroke();
    }
}


/* ----------------------------------------------------------------
   A.3 — Mouse event handlers for drawing
   ----------------------------------------------------------------
   mousedown: Start a new stroke.
   mousemove: If drawing, add the current mouse position to the stroke.
   mouseup:   Finish the stroke, save it, and trigger 3D mesh generation.

   We constrain drawing to the RIGHT side of the axis (x >= AXIS_X).
   ---------------------------------------------------------------- */

function getCanvasPos(event) {
    // Convert page coordinates to canvas-local coordinates
    const rect = canvas.getBoundingClientRect();
    return {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top
    };
}

canvas.addEventListener('mousedown', (e) => {
    const pos = getCanvasPos(e);
    // Only allow drawing on the right side of the axis
    if (pos.x < AXIS_X) return;

    isDrawing = true;
    currentStroke = [pos]; // Start new stroke with the first point
});

canvas.addEventListener('mousemove', (e) => {
    if (!isDrawing) return;
    const pos = getCanvasPos(e);

    // Clamp x to the right side of the axis (x >= AXIS_X)
    pos.x = Math.max(pos.x, AXIS_X);

    currentStroke.push(pos);
    redrawCanvas();
});

canvas.addEventListener('mouseup', () => {
    if (!isDrawing) return;
    isDrawing = false;

    // Save the completed stroke (only if it has enough points)
    if (currentStroke && currentStroke.length >= 2) {
        strokes.push(currentStroke);
    }
    currentStroke = null;

    // --- Extract profile points and generate 3D mesh ---
    extractProfilePoints();
    generateAndDisplayMesh();
});

canvas.addEventListener('mouseleave', () => {
    // If the mouse leaves the canvas while drawing, finish the stroke
    if (isDrawing) {
        isDrawing = false;
        if (currentStroke && currentStroke.length >= 2) {
            strokes.push(currentStroke);
        }
        currentStroke = null;
        extractProfilePoints();
        generateAndDisplayMesh();
    }
});


/* ----------------------------------------------------------------
   A.4 — Extract and smooth profile points
   ----------------------------------------------------------------
   After drawing, we need to convert the raw canvas pixel coordinates
   into a clean array of (radius, height) values for the 3D algorithm.

   Steps:
   1. Merge all strokes into one array of canvas points
   2. Sort by Y coordinate (top to bottom on canvas = bottom to top in 3D)
   3. Apply moving-average smoothing to reduce hand tremor noise
   4. Resample to evenly-spaced points along the height
   5. Convert canvas coordinates to 3D world coordinates:
      - radius = (x - AXIS_X) * MM_PER_PIXEL   (distance from axis)
      - height = (canvas.height - y) * MM_PER_PIXEL   (flip Y: canvas y↓, 3D y↑)
   ---------------------------------------------------------------- */
function extractProfilePoints() {
    // 1. Merge all strokes into a single list of canvas points
    let allPoints = [];
    for (const stroke of strokes) {
        allPoints = allPoints.concat(stroke);
    }

    if (allPoints.length < 2) {
        profilePoints = [];
        return;
    }

    // 2. Sort points by Y coordinate (top of canvas first)
    //    This ensures the profile goes from top to bottom consistently
    allPoints.sort((a, b) => a.y - b.y);

    // 3. Remove duplicate Y values (keep one point per Y level)
    //    When the user draws horizontally, multiple points can share the same Y.
    //    We average the X values at each Y level.
    const yMap = new Map();
    for (const p of allPoints) {
        const yRounded = Math.round(p.y);
        if (!yMap.has(yRounded)) {
            yMap.set(yRounded, { sumX: 0, count: 0 });
        }
        yMap.get(yRounded).sumX += p.x;
        yMap.get(yRounded).count += 1;
    }

    let cleanPoints = [];
    for (const [y, data] of yMap) {
        cleanPoints.push({ x: data.sumX / data.count, y: y });
    }
    cleanPoints.sort((a, b) => a.y - b.y);

    // 4. Smoothing: Moving Average (window of 5)
    //    -------------------------------------------------------
    //    Raw mouse input is noisy — the line is jaggy because of
    //    hand tremor and pixel-level variations. A moving average
    //    replaces each point's X value with the average of itself
    //    and its neighbors. This produces a smoother curve.
    //
    //    For a window of 5 at point i:
    //    smoothed_x[i] = (x[i-2] + x[i-1] + x[i] + x[i+1] + x[i+2]) / 5
    //    -------------------------------------------------------
    const SMOOTH_WINDOW = 5;
    const halfWin = Math.floor(SMOOTH_WINDOW / 2);
    const smoothed = [];

    for (let i = 0; i < cleanPoints.length; i++) {
        let sumX = 0;
        let count = 0;
        for (let j = i - halfWin; j <= i + halfWin; j++) {
            if (j >= 0 && j < cleanPoints.length) {
                sumX += cleanPoints[j].x;
                count++;
            }
        }
        smoothed.push({ x: sumX / count, y: cleanPoints[i].y });
    }

    // 5. Resample to ~80 evenly-spaced points along the height
    //    -------------------------------------------------------
    //    The raw points are unevenly distributed (dense where the
    //    user drew slowly, sparse where they drew fast). We create
    //    a new set of points at regular Y intervals by linearly
    //    interpolating between the existing points.
    //    -------------------------------------------------------
    const TARGET_POINTS = 50; // Fewer points = fewer cubes = better performance
    const yMin = smoothed[0].y;
    const yMax = smoothed[smoothed.length - 1].y;
    const yStep = (yMax - yMin) / (TARGET_POINTS - 1);

    const resampled = [];
    let srcIdx = 0; // Index into the smoothed array

    for (let i = 0; i < TARGET_POINTS; i++) {
        const targetY = yMin + i * yStep;

        // Advance srcIdx until smoothed[srcIdx+1].y >= targetY
        while (srcIdx < smoothed.length - 2 && smoothed[srcIdx + 1].y < targetY) {
            srcIdx++;
        }

        // Linear interpolation between smoothed[srcIdx] and smoothed[srcIdx+1]
        const p0 = smoothed[srcIdx];
        const p1 = smoothed[Math.min(srcIdx + 1, smoothed.length - 1)];
        const segmentLength = p1.y - p0.y;

        let t = 0;
        if (segmentLength > 0) {
            t = (targetY - p0.y) / segmentLength;
            t = Math.max(0, Math.min(1, t)); // clamp to [0, 1]
        }

        const interpX = p0.x + t * (p1.x - p0.x);

        resampled.push({ x: interpX, y: targetY });
    }

    // 6. Convert canvas coordinates → 3D world coordinates (radius, height in mm)
    //    -------------------------------------------------------
    //    Canvas coordinate system:     3D coordinate system:
    //      x → (left to right)          x → (radius from axis)
    //      y ↓ (top to bottom)          y ↑ (height, upward)
    //
    //    radius = (canvasX - AXIS_X) * MM_PER_PIXEL
    //    height = (canvas.height - canvasY) * MM_PER_PIXEL
    //
    //    The AXIS_X offset converts canvas X to distance-from-axis.
    //    The Y flip converts canvas top-down to 3D bottom-up.
    //    MM_PER_PIXEL scales pixels to millimeters for 3D printing.
    //    -------------------------------------------------------
    profilePoints = [];
    for (const p of resampled) {
        const radius = (p.x - AXIS_X) * MM_PER_PIXEL;
        const height = (canvas.height - p.y) * MM_PER_PIXEL;

        // Ensure radius is non-negative (point must be on or to the right of axis)
        profilePoints.push({
            radius: Math.max(radius, 0),
            height: height
        });
    }
}


/* ================================================================
   SECTION B — SURFACE OF REVOLUTION ALGORITHM (CUBE-BASED)
   ================================================================
   This is the CORE of the project. We take the 2D profile curve
   and mathematically revolve it 360° around the Y-axis to create
   a 3D shape — but instead of building a smooth triangle surface,
   we FILL THE SHAPE WITH SMALL CUBES (voxels).

   ┌─────────────────────────────────────────────────────────┐
   │  WHAT IS A SURFACE OF REVOLUTION?                       │
   │                                                         │
   │  Imagine holding a 2D shape (like the profile of a vase)│
   │  against a potter's wheel. As the wheel spins, the      │
   │  shape traces out a 3D surface. Mathematically, we       │
   │  rotate each point of the 2D profile around the Y-axis  │
   │  by every angle from 0 to 2π (360°).                    │
   │                                                         │
   │  A point (r, h) in 2D becomes a CIRCLE of points in 3D: │
   │                                                         │
   │    x_3D = r × cos(θ)                                    │
   │    y_3D = h           (height stays the same)           │
   │    z_3D = r × sin(θ)                                    │
   │                                                         │
   │  where θ goes from 0 to 2π.                             │
   │                                                         │
   │  Source: Wikipedia — Surface of Revolution               │
   │  https://en.wikipedia.org/wiki/Surface_of_revolution     │
   └─────────────────────────────────────────────────────────┘

   WHY CUBES?
   ──────────
   Instead of connecting computed 3D positions into a smooth
   triangle mesh (which requires understanding winding order,
   normals, watertight sealing, etc.), we use the simplest
   possible 3D primitive: THE CUBE.

   At each computed 3D position, we place a small cube.
   Think of it like building with tiny LEGO bricks or Minecraft
   blocks — the shape emerges from many small cubes placed
   together.

   This approach is simpler because:
   ✓ A cube's geometry is trivially defined (6 faces, 12 triangles)
   ✓ No need to worry about winding order between adjacent elements
   ✓ No need to explicitly "seal" edges or make the mesh watertight
   ✓ Wall thickness is just "fill cubes between inner and outer radius"
   ✓ Drainage hole is just "don't place cubes there"

   Each cube has 6 faces. Each face is made of 2 triangles.
   So each cube = 12 triangles = 36 vertices.
   We build every cube's triangles by hand to understand the process.
   ================================================================ */


/* ----------------------------------------------------------------
   B.1 — HELPER: Generate the 36 vertices (12 triangles) for one cube
   ----------------------------------------------------------------

   A cube centered at position (cx, cy, cz) with size s:

          E ────── F          Vertices:
         /|       /|            A = (cx - hs, cy - hs, cz + hs)  bottom-left-front
        / |      / |            B = (cx + hs, cy - hs, cz + hs)  bottom-right-front
       A ────── B  |            C = (cx + hs, cy + hs, cz + hs)  top-right-front
       |  H ────|─ G            D = (cx - hs, cy + hs, cz + hs)  top-left-front
       | /      | /             E = (cx - hs, cy + hs, cz - hs)  top-left-back
       |/       |/              F = (cx + hs, cy + hs, cz - hs)  top-right-back
       D ────── C               G = (cx + hs, cy - hs, cz - hs)  bottom-right-back
                                H = (cx - hs, cy - hs, cz - hs)  bottom-left-back

   hs = half-size = s / 2

   Each face needs 2 triangles (a quad split diagonally).
   We push all 36 vertex positions (12 triangles × 3 vertices × 3 floats)
   directly into the flat vertices array.
   ---------------------------------------------------------------- */

function addCubeVertices(vertices, cx, cy, cz, s, colors, r, g, b) {
    const hs = s / 2; // half-size

    // Compute the 8 corners of the cube
    // We name them by position: (±x, ±y, ±z) relative to center
    const x0 = cx - hs, x1 = cx + hs;
    const y0 = cy - hs, y1 = cy + hs;
    const z0 = cz - hs, z1 = cz + hs;

    //  Each face is defined by 4 corners → 2 triangles → 6 vertices.
    //  We push (x, y, z) for each vertex.
    //
    //  Convention: vertices are listed COUNTER-CLOCKWISE when
    //  looking at the face from OUTSIDE the cube. This ensures
    //  the normal (computed by the cross product) points outward.

    // --- FRONT face (+Z) ---
    //   D ── C       Triangle 1: A, B, C
    //   |    |       Triangle 2: A, C, D
    //   A ── B
    vertices.push(
        x0, y0, z1,  x1, y0, z1,  x1, y1, z1,  // Tri 1: A, B, C
        x0, y0, z1,  x1, y1, z1,  x0, y1, z1    // Tri 2: A, C, D
    );

    // --- BACK face (-Z) ---
    //   F ── E       Triangle 1: G, H, E
    //   |    |       Triangle 2: G, E, F
    //   G ── H
    vertices.push(
        x1, y0, z0,  x0, y0, z0,  x0, y1, z0,  // Tri 1: G, H, E
        x1, y0, z0,  x0, y1, z0,  x1, y1, z0    // Tri 2: G, E, F
    );

    // --- TOP face (+Y) ---
    //   E ── F       Triangle 1: D, C, F
    //   |    |       Triangle 2: D, F, E
    //   D ── C
    vertices.push(
        x0, y1, z1,  x1, y1, z1,  x1, y1, z0,  // Tri 1: D, C, F
        x0, y1, z1,  x1, y1, z0,  x0, y1, z0    // Tri 2: D, F, E
    );

    // --- BOTTOM face (-Y) ---
    //   H ── G       Triangle 1: H, G, B
    //   |    |       Triangle 2: H, B, A
    //   A ── B
    vertices.push(
        x0, y0, z0,  x1, y0, z0,  x1, y0, z1,  // Tri 1: H, G, B
        x0, y0, z0,  x1, y0, z1,  x0, y0, z1    // Tri 2: H, B, A
    );

    // --- RIGHT face (+X) ---
    //   C ── F       Triangle 1: B, G, F
    //   |    |       Triangle 2: B, F, C
    //   B ── G
    vertices.push(
        x1, y0, z1,  x1, y0, z0,  x1, y1, z0,  // Tri 1: B, G, F
        x1, y0, z1,  x1, y1, z0,  x1, y1, z1    // Tri 2: B, F, C
    );

    // --- LEFT face (-X) ---
    //   E ── D       Triangle 1: H, A, D
    //   |    |       Triangle 2: H, D, E
    //   H ── A
    vertices.push(
        x0, y0, z0,  x0, y0, z1,  x0, y1, z1,  // Tri 1: H, A, D
        x0, y0, z0,  x0, y1, z1,  x0, y1, z0    // Tri 2: H, D, E
    );

    // ── VERTEX COLORS ──
    // Each cube has 36 vertices (12 triangles × 3 vertices).
    // We assign the SAME color (r, g, b) to every vertex of this cube.
    // This means the whole cube will have one uniform color.
    //
    // The color values are in the range [0, 1], not [0, 255].
    // Three.js reads these from the 'color' BufferAttribute, and
    // the GPU uses them to paint each pixel of each triangle.
    for (let v = 0; v < 36; v++) {
        colors.push(r, g, b);
    }
}


/**
 * generatePotGeometry()
 *
 * Takes the 2D profile points and parameters, and builds the
 * 3D pot by placing cubes at every computed revolution position.
 *
 * @param {Array}  profile       - Array of {radius, height} objects (the 2D profile)
 * @param {number} segments      - Number of angular slices around the revolution (e.g., 36)
 * @param {number} wallThickness - Thickness of the pot wall in mm
 * @param {number} holeRadius    - Radius of the drainage hole at the bottom in mm
 * @returns {THREE.BufferGeometry} The complete 3D pot mesh made of cubes
 */
function generatePotGeometry(profile, segments, wallThickness, holeRadius, topColor, bottomColor) {

    // ============================================================
    // STEP 1 — VALIDATE THE PROFILE
    // ============================================================
    if (!profile || profile.length < 2) {
        return null;
    }

    const N = segments;        // Number of angular slices around Y-axis
    const P = profile.length;  // Number of points along the profile

    // ============================================================
    // STEP 2 — COMPUTE THE ANGLE STEP
    // ============================================================
    //
    //  We divide the full circle (2π radians = 360°) into N equal
    //  slices. The angle between consecutive slices is:
    //
    //    angleStep = 2π / N
    //
    //  For example, with N = 36:
    //    angleStep = 2π / 36 ≈ 0.1745 radians = 10°
    //
    //  More slices = rounder pot (but more cubes → slower).
    //  Fewer slices = more angular/faceted pot (but faster).

    const angleStep = (2 * Math.PI) / N;


    // ============================================================
    // STEP 3 — DETERMINE THE CUBE SIZE
    // ============================================================
    //
    //  We want the cubes to be TOUCHING or SLIGHTLY OVERLAPPING
    //  so the pot wall is SOLID — no holes or gaps.
    //
    //  Think of it like building a wall with bricks: each brick
    //  sits flush against its neighbors, leaving no gaps.
    //
    //  We compute:
    //    verticalSpacing = height range / number of points
    //
    //  For the ANGULAR direction, the arc-length between cubes
    //  depends on the radius: at wider parts of the pot, the
    //  circumference is larger so we need bigger cubes (or more
    //  of them). We use the MAXIMUM radius to compute a cube size
    //  that ensures coverage even at the widest part.
    //
    //  Scale factor = 1.15 (cubes overlap by ~15%)
    //  This guarantees NO GAPS even where spacing isn't perfectly uniform.
    //  Overlapping cubes are invisible to the viewer — the GPU just
    //  draws both and the one in front wins (z-buffer).

    const heightRange = Math.abs(profile[0].height - profile[P - 1].height);
    const verticalSpacing = heightRange / (P - 1);

    // Find the maximum radius in the profile (widest part of the pot)
    let maxRadius = 0;
    for (let i = 0; i < P; i++) {
        if (profile[i].radius > maxRadius) maxRadius = profile[i].radius;
    }

    // Arc-length spacing at the widest part: circumference / N segments
    const maxAngularSpacing = (2 * Math.PI * maxRadius) / N;

    // Use the LARGER of the two spacings, then scale UP by 1.15
    // so cubes always overlap their neighbors → no holes!
    const cubeSize = Math.max(verticalSpacing, maxAngularSpacing) * 1.15;

    // Safety: clamp to a minimum size
    const finalCubeSize = Math.max(cubeSize, 0.3);

    // The flat array that will hold ALL vertex data for ALL cubes.
    // Each cube adds 36 vertices × 3 floats = 108 floats.
    const vertices = [];

    // ============================================================
    // COLOR GRADIENT — VERTEX COLORS
    // ============================================================
    //
    //  ┌─────────────────────────────────────────────────────┐
    //  │  WHAT ARE VERTEX COLORS?                            │
    //  │                                                     │
    //  │  In 3D graphics, color can be stored PER VERTEX.    │
    //  │  Each vertex of each triangle gets its own (R, G, B)│
    //  │  color value. The GPU then INTERPOLATES the color   │
    //  │  smoothly across the triangle's surface.            │
    //  │                                                     │
    //  │  For our pot, we use this to create a COLOR GRADIENT│
    //  │  from top to bottom. We pick a "top color" and a    │
    //  │  "bottom color", then for each cube, we compute a   │
    //  │  blend between the two based on the cube's height:  │
    //  │                                                     │
    //  │    t = (cubeY - minY) / (maxY - minY)   (0 to 1)   │
    //  │                                                     │
    //  │    color_R = bottomR + t × (topR - bottomR)         │
    //  │    color_G = bottomG + t × (topG - bottomG)         │
    //  │    color_B = bottomB + t × (topB - bottomB)         │
    //  │                                                     │
    //  │  t = 0 at the bottom → uses bottom color            │
    //  │  t = 1 at the top    → uses top color               │
    //  │  t = 0.5 in the middle → 50/50 blend of both colors │
    //  │                                                     │
    //  │  This is called LINEAR INTERPOLATION (lerp).        │
    //  └─────────────────────────────────────────────────────┘
    //
    //  The colors array stores (R, G, B) for every vertex,
    //  in the same order as the vertices array stores (X, Y, Z).
    //  At the end, we set this as the 'color' BufferAttribute.

    const colors = [];

    // Find the min and max height so we can normalize to [0, 1]
    const minY = profile[P - 1].height;  // bottom of the pot
    const maxY = profile[0].height;      // top of the pot
    const heightSpan = maxY - minY;

    // Extract RGB components from the hex colors (0-1 range)
    // topColor and bottomColor are THREE.Color objects.
    const topR = topColor.r,  topG = topColor.g,  topB = topColor.b;
    const botR = bottomColor.r, botG = bottomColor.g, botB = bottomColor.b;


    // ============================================================
    // STEP 4 — THE CORE LOOP: REVOLVE AND PLACE CUBES
    // ============================================================
    //
    //  This is where the Surface of Revolution math happens!
    //
    //  For each profile point (r, h) and each angle θ:
    //
    //  ┌───────────────────────────────────────────────┐
    //  │  x_3D  =  r  ×  cos(θ)                       │
    //  │  y_3D  =  h        (height stays the same)    │
    //  │  z_3D  =  r  ×  sin(θ)                       │
    //  └───────────────────────────────────────────────┘
    //
    //  Instead of connecting these positions into a smooth surface,
    //  we place a CUBE at each computed (x, y, z) position.
    //
    //  To give the pot WALL THICKNESS, we don't just place cubes
    //  on the outer surface — we FILL cubes between the outer
    //  radius and the inner radius:
    //
    //    outerR = profile[i].radius           (what the user drew)
    //    innerR = max(outerR - wallThickness, 0)
    //
    //  Then for each angle θ, we step from innerR to outerR in
    //  increments of cubeSize and place a cube at each position.
    //  This fills the wall with a solid layer of cubes.
    //
    //    innerR ├──█──█──█──█──┤ outerR
    //                ↑
    //           cubes filling the wall

    for (let i = 0; i < P; i++) {

        // --- Outer and inner radius at this height level ---
        const outerR = profile[i].radius;
        const innerR = Math.max(outerR - wallThickness, 0);
        const h = profile[i].height;

        for (let j = 0; j < N; j++) {

            // --- Compute the angle for this slice ---
            //  θ_j = j × (2π / N)
            const theta = j * angleStep;

            // --- Precompute cos and sin (used for ALL cubes at this angle) ---
            //  cos(θ) and sin(θ) define the direction from the Y-axis
            //  to this angular position. They are the X and Z components
            //  of a UNIT vector pointing outward at angle θ.
            const cosTheta = Math.cos(theta);
            const sinTheta = Math.sin(theta);

            // --- Fill cubes from inner radius to outer radius ---
            //  We step outward from innerR to outerR in steps of
            //  finalCubeSize. At each step, we place a cube.
            //
            //  The cubes overlap slightly (because finalCubeSize has
            //  a 1.15 scale factor) which ensures NO GAPS in the wall.
            //
            //  We use Math.ceil to guarantee at least enough cubes
            //  to cover the entire wall thickness.

            const numRadialSteps = Math.max(1, Math.ceil((outerR - innerR) / finalCubeSize));

            for (let k = 0; k <= numRadialSteps; k++) {
                // Interpolate radius from inner to outer
                //   t goes from 0 (inner) to 1 (outer)
                const t = numRadialSteps === 0 ? 0.5 : k / numRadialSteps;
                const r = innerR + t * (outerR - innerR);

                // ┌─────────────────────────────────────────┐
                // │  THE KEY EQUATIONS (Surface of Revolution)│
                // │                                          │
                // │  x = r × cos(θ)                          │
                // │  y = h          (height, no change)      │
                // │  z = r × sin(θ)                          │
                // │                                          │
                // │  This places the cube at the correct 3D  │
                // │  position on the circular cross-section  │
                // │  at this height level.                   │
                // └─────────────────────────────────────────┘
                const x = r * cosTheta;
                const y = h;
                const z = r * sinTheta;

                // --- Compute the color for this cube based on its height ---
                //  colorT = how far up the pot this cube is (0 = bottom, 1 = top)
                //  We use linear interpolation (lerp) to blend between
                //  the bottom color and the top color.
                const colorT = heightSpan > 0 ? (y - minY) / heightSpan : 0.5;
                const cr = botR + colorT * (topR - botR);
                const cg = botG + colorT * (topG - botG);
                const cb = botB + colorT * (topB - botB);

                // Place a cube at this 3D position with this color!
                addCubeVertices(vertices, x, y, z, finalCubeSize, colors, cr, cg, cb);
            }
        }
    }


    // ============================================================
    // STEP 5 — BUILD THE BOTTOM (FLAT FLOOR WITH DRAINAGE HOLE)
    // ============================================================
    //
    //  The pot needs a solid bottom. We fill it with cubes in a
    //  flat ring from the drainage hole radius to the outer radius
    //  at the bottom height.
    //
    //  If holeRadius = 0: cubes fill all the way to the center.
    //  If holeRadius > 0: cubes only go from holeRadius outward,
    //                      leaving the center open for drainage.
    //
    //  We only need ONE layer of cubes for the bottom floor.
    //
    //  Top view of the bottom:
    //
    //       ██████████████████
    //     ████████████████████████
    //    ███████              ███████
    //    ██████    (hole)     ██████
    //    ███████              ███████
    //     ████████████████████████
    //       ██████████████████

    const bottomHeight = profile[P - 1].height; // Y-position of the bottom
    const bottomOuterR = profile[P - 1].radius; // Outer radius at the bottom

    // How many cubes fit from the hole edge to the outer radius?
    const effectiveHoleR = Math.max(holeRadius, 0);
    const bottomFillRange = bottomOuterR - effectiveHoleR;
    const numBottomRadial = Math.max(1, Math.ceil(bottomFillRange / finalCubeSize));

    for (let j = 0; j < N; j++) {
        const theta = j * angleStep;
        const cosTheta = Math.cos(theta);
        const sinTheta = Math.sin(theta);

        for (let k = 0; k <= numBottomRadial; k++) {
            const t = numBottomRadial === 0 ? 0.5 : k / numBottomRadial;
            const r = effectiveHoleR + t * bottomFillRange;

            const x = r * cosTheta;
            const z = r * sinTheta;

            // Bottom cubes use the bottom color (t = 0)
            addCubeVertices(vertices, x, bottomHeight, z, finalCubeSize, colors, botR, botG, botB);
        }
    }


    // ============================================================
    // STEP 6 — BUILD THE THREE.js BUFFER GEOMETRY
    // ============================================================
    //
    //  Now we have a flat array of vertex coordinates — every 3
    //  floats represent one vertex (x, y, z), and every 3 vertices
    //  represent one triangle. All cubes have been decomposed into
    //  triangles and pushed into this array.
    //
    //  We create a Three.js BufferGeometry:
    //    1. Convert the array to a Float32Array (typed array, fast for GPU)
    //    2. Set it as the "position" attribute
    //    3. Call computeVertexNormals() — this calculates the direction
    //       each face/vertex is "pointing", which is needed for lighting
    //       to shade the cubes correctly (bright on faces toward the light,
    //       dark on faces away from the light).

    const geometry = new THREE.BufferGeometry();
    const positionArray = new Float32Array(vertices);

    geometry.setAttribute('position', new THREE.BufferAttribute(positionArray, 3));

    // --- Set the vertex colors ---
    // The 'color' attribute has 3 components per vertex: (R, G, B), each in [0, 1].
    // Three.js reads this when the material has vertexColors = true.
    const colorArray = new Float32Array(colors);
    geometry.setAttribute('color', new THREE.BufferAttribute(colorArray, 3));

    geometry.computeVertexNormals();

    return geometry;
}


/* ================================================================
   SECTION C — THREE.js SCENE SETUP
   ================================================================
   We use Three.js ONLY for:
     1. Rendering the 3D mesh we built by hand (not for generating it)
     2. Camera controls (orbit, zoom, pan)
     3. Lighting so the pot looks 3D with shading
   ================================================================ */

// --- Get the container element where Three.js will render ---
const container = document.getElementById('three-container');

// --- Create the Scene ---
// The Scene is the 3D "world" that holds all objects, lights, etc.
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d1117);

// --- Create the Camera ---
// PerspectiveCamera simulates human vision with perspective foreshortening.
// Parameters: FOV (degrees), aspect ratio, near clipping plane, far clipping plane
const camera = new THREE.PerspectiveCamera(
    45,                                           // Field of view in degrees
    container.clientWidth / container.clientHeight, // Aspect ratio (width / height)
    0.1,                                          // Near clipping plane (mm)
    10000                                         // Far clipping plane (mm)
);
camera.position.set(80, 100, 150); // Position the camera to see a typical pot
camera.lookAt(0, 40, 0);          // Point the camera at roughly the center of the pot

// --- Create the Renderer ---
// WebGLRenderer draws the scene using WebGL (GPU-accelerated 3D graphics)
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(window.devicePixelRatio);
container.appendChild(renderer.domElement); // Add the <canvas> element to the page

// --- Create OrbitControls ---
// Allows the user to rotate (left-click drag), zoom (scroll), pan (right-click drag)
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;  // Smooth deceleration when rotating
controls.dampingFactor = 0.08;
controls.target.set(0, 40, 0); // Point of interest (center of the pot area)
controls.update();

// --- Add Lights ---
// Without lights, everything is black. We add:
//   1. Ambient light: dim all-around illumination (fills shadows)
//   2. Directional light: simulates sunlight from a specific direction (creates shadows/highlights)
//   3. A secondary directional light from another angle for softer fill

const ambientLight = new THREE.AmbientLight(0xffffff, 0.4); // White light, 40% intensity
scene.add(ambientLight);

const mainLight = new THREE.DirectionalLight(0xffffff, 0.9);
mainLight.position.set(100, 200, 150); // Upper-right-front
scene.add(mainLight);

const fillLight = new THREE.DirectionalLight(0xaaccff, 0.3);
fillLight.position.set(-80, 50, -100); // Lower-left-back, slightly blue
scene.add(fillLight);

// --- Add a Grid Helper ---
// A flat grid on the ground plane (Y = 0) for spatial reference
const gridHelper = new THREE.GridHelper(200, 20, 0x1a3050, 0x111a28);
scene.add(gridHelper);

// --- Material for the Pot ---
// MeshStandardMaterial responds to lights, giving a realistic appearance.
// We use a terracotta-like color.
// --- Material for the Pot ---
//
// vertexColors: true  — this is the KEY setting that tells Three.js to
//   read colors from the geometry's 'color' attribute instead of using
//   a single uniform color. Each vertex can have its own (R, G, B) and
//   the GPU blends them across each triangle face.
//
// Without vertexColors, the whole pot would be one solid color.
// WITH vertexColors, we get a smooth gradient from top to bottom.

const potMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,     // USE PER-VERTEX COLORS from the geometry
    roughness: 0.7,         // Slightly rough (matte)
    metalness: 0.05,        // Not metallic
    side: THREE.DoubleSide, // Render both sides of each triangle
    flatShading: true       // Each triangle face gets its own flat normal
});

// --- The pot mesh object (will be replaced each time the profile changes) ---
let potMesh = null;

// --- Animation Loop ---
// This runs ~60 times per second (requestAnimationFrame) and re-renders the scene.
function animate() {
    requestAnimationFrame(animate);
    controls.update(); // Update orbit controls (for damping)
    renderer.render(scene, camera);
}
animate();

// --- Handle window/container resize ---
window.addEventListener('resize', () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
});


/* ----------------------------------------------------------------
   C.2 — Update the 3D mesh in the scene
   ----------------------------------------------------------------
   Called every time the profile changes (after drawing or slider
   adjustment). Removes the old mesh, creates a new one, and adds
   it to the scene.
   ---------------------------------------------------------------- */
function updateMesh(geometry) {
    // Remove old pot mesh from the scene
    if (potMesh) {
        scene.remove(potMesh);
        potMesh.geometry.dispose(); // Free GPU memory
        potMesh = null;
    }

    if (!geometry) return;

    // Create a new mesh with the generated geometry and our material
    potMesh = new THREE.Mesh(geometry, potMaterial);
    scene.add(potMesh);
}


/* ================================================================
   SECTION D — STL EXPORT
   ================================================================
   STL (STereoLithography) is the standard file format for 3D
   printing. An STL file contains a list of triangles, each with:
     - A normal vector (direction the face points)
     - 3 vertex positions (x, y, z) in millimeters
   That's it — no color, no texture, just geometry.

   We use Three.js's STLExporter to convert our mesh into binary
   STL data, then trigger a file download.
   ================================================================ */

const exporter = new STLExporter();

function exportSTL() {
    if (!potMesh) {
        alert('Nothing to export! Draw a pot profile first.');
        return;
    }

    // Parse the mesh into binary STL format
    // Binary STL is smaller and universally supported by 3D printing slicers.
    const stlData = exporter.parse(potMesh, { binary: true });

    // Create a downloadable file
    const blob = new Blob([stlData], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);

    // Trigger download by creating a temporary <a> link and clicking it
    const link = document.createElement('a');
    link.href = url;
    link.download = 'flowerpot.stl';
    link.click();

    // Clean up the temporary URL
    URL.revokeObjectURL(url);
}


/* ================================================================
   SECTION E — WIRING / EVENT HANDLING
   ================================================================
   Connect all the UI controls to the appropriate functions.
   ================================================================ */

// --- Get slider and button elements ---
const sliderSegments  = document.getElementById('slider-segments');
const sliderThickness = document.getElementById('slider-thickness');
const sliderHole      = document.getElementById('slider-hole');
const valSegments     = document.getElementById('val-segments');
const valThickness    = document.getElementById('val-thickness');
const valHole         = document.getElementById('val-hole');
const btnClear        = document.getElementById('btn-clear');
const btnUndo         = document.getElementById('btn-undo');
const btnExport       = document.getElementById('btn-export');
const colorTopInput   = document.getElementById('color-top');
const colorBotInput   = document.getElementById('color-bottom');


/**
 * generateAndDisplayMesh()
 *
 * The main pipeline function. Called whenever:
 *   - The user finishes a stroke (mouseup on canvas)
 *   - A slider value changes
 *
 * Reads the current parameters, runs the algorithm, updates the 3D view.
 */
function generateAndDisplayMesh() {
    if (profilePoints.length < 2) {
        updateMesh(null);
        return;
    }

    const segments      = parseInt(sliderSegments.value);
    const wallThickness  = parseFloat(sliderThickness.value);
    const holeRadius     = parseFloat(sliderHole.value);

    // --- Parse the gradient colors ---
    // The color picker gives us a hex string like "#e94560".
    // THREE.Color can parse this directly into (r, g, b) in [0, 1].
    const topColor    = new THREE.Color(colorTopInput.value);
    const bottomColor = new THREE.Color(colorBotInput.value);

    // --- Run the Surface of Revolution algorithm ---
    const geometry = generatePotGeometry(profilePoints, segments, wallThickness, holeRadius, topColor, bottomColor);

    // --- Update the 3D scene ---
    updateMesh(geometry);
}


// --- Slider event listeners ---
sliderSegments.addEventListener('input', () => {
    valSegments.textContent = sliderSegments.value;
    generateAndDisplayMesh();
});

sliderThickness.addEventListener('input', () => {
    valThickness.textContent = parseFloat(sliderThickness.value).toFixed(1);
    generateAndDisplayMesh();
});

sliderHole.addEventListener('input', () => {
    valHole.textContent = parseFloat(sliderHole.value).toFixed(1);
    generateAndDisplayMesh();
});

// --- Color picker event listeners ---
colorTopInput.addEventListener('input', () => { generateAndDisplayMesh(); });
colorBotInput.addEventListener('input', () => { generateAndDisplayMesh(); });


// --- Clear button: reset everything ---
btnClear.addEventListener('click', () => {
    strokes = [];
    currentStroke = null;
    profilePoints = [];
    isDrawing = false;
    redrawCanvas();
    updateMesh(null);
});


// --- Undo button: remove the last stroke ---
btnUndo.addEventListener('click', () => {
    if (strokes.length > 0) {
        strokes.pop(); // Remove last stroke
        redrawCanvas();
        extractProfilePoints();
        generateAndDisplayMesh();
    }
});


// --- Export STL button ---
btnExport.addEventListener('click', exportSTL);


// --- Initial canvas draw (show grid + axis on page load) ---
drawCanvasBackground();
