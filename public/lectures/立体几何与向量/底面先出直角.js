import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 数学 [x, y, z]（x 右，y 后，z 上）→ Three.js（y 朝上）。取 −y 保持右手系。
const toThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const CABINET_K = Math.SQRT2 / 4;

const EDGE = 0x3a4460;
const PLANE = 0x4f7cff;
const TARGET = 0x3ddc84;
const NORMAL = 0xff4d6d;
const AXIS = { x: 0xff2d2d, y: 0x1faa4a, z: 0x2f6bff };

// H 原点；HC→+x；HB→+y；HP→+z（须先有 HB⊥HC）
const SQ5 = Math.sqrt(5);
const H = [0, 0, 0];
const C = [2 * SQ5, 0, 0];
const B = [0, SQ5, 0];
const P = [0, 0, SQ5];
const A = [-2 * SQ5 / 5, SQ5 / 5, 0];
const D = [8 * SQ5 / 5, -4 * SQ5 / 5, 0];
// PB 中点 M：同时也是 H、C 到棱 PB 的垂足
const M = [0, SQ5 / 2, SQ5 / 2];
// 法向量对照（数学坐标）：n1 = (1,0,0)，n2 ∥ (-1,-2,-2)
const N1_DIR = [1, 0, 0];
const N2_DIR = [-1, -2, -2];

const GRID_SIZE = 12;
const HALF = GRID_SIZE / 2;

function line(parent, a, b, color, dashed = false) {
    const geo = new THREE.BufferGeometry().setFromPoints([toThree(a), toThree(b)]);
    const obj = dashed
        ? new THREE.Line(geo, new THREE.LineDashedMaterial({ color, dashSize: 0.09, gapSize: 0.055 }))
        : new THREE.Line(geo, new THREE.LineBasicMaterial({ color }));
    if (dashed) obj.computeLineDistances();
    parent.add(obj);
    return obj;
}
function polygon(parent, pts, opacity, color = PLANE) {
    const p = pts.map(toThree);
    const verts = [];
    for (let i = 1; i < p.length - 1; i++) verts.push(...p[0].toArray(), ...p[i].toArray(), ...p[i + 1].toArray());
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    parent.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false
    })));
}
function dot(parent, p, r = 0.06) {
    const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(r, 20, 14),
        new THREE.MeshStandardMaterial({ color: 0x172033, roughness: 0.45 })
    );
    mesh.position.copy(toThree(p));
    parent.add(mesh);
}
function parseLabelParts(text) {
    const parts = [];
    const re = /√([0-9]+(?:\/[0-9]+)?)/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
        if (m.index > last) parts.push({ kind: 'plain', s: text.slice(last, m.index) });
        parts.push({ kind: 'sqrt', s: m[1] });
        last = m.index + m[0].length;
    }
    if (last < text.length) parts.push({ kind: 'plain', s: text.slice(last) });
    return parts.length ? parts : [{ kind: 'plain', s: text }];
}
function spriteText(text, color, worldH = 0.22) {
    const board = document.createElement('canvas');
    const ctx = board.getContext('2d');
    const font = '700 96px "Cambria Math", "Times New Roman", "Microsoft YaHei", serif';
    const parts = parseLabelParts(text);
    ctx.font = font;
    const padX = 18;
    const height = 128;
    const baseline = height / 2 + 6;
    const radicalGap = 10;
    const barPad = 6;
    let contentW = 0;
    parts.forEach((p) => {
        if (p.kind === 'plain') contentW += ctx.measureText(p.s).width;
        else {
            const rw = ctx.measureText(p.s).width;
            contentW += 28 + barPad + rw + 4;
        }
    });
    const width = Math.ceil(contentW + padX * 2);
    board.width = width;
    board.height = height;
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let x = padX;
    parts.forEach((p) => {
        if (p.kind === 'plain') {
            ctx.fillText(p.s, x, baseline);
            x += ctx.measureText(p.s).width;
            return;
        }
        const rw = ctx.measureText(p.s).width;
        const tipX = x + 4;
        const tipY = baseline + 28;
        const kinkX = tipX + 10;
        const kinkY = baseline + 10;
        const topX = kinkX + 14;
        const topY = baseline - 38;
        const barEnd = topX + barPad + rw + 2;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(kinkX, kinkY);
        ctx.lineTo(topX, topY);
        ctx.lineTo(barEnd, topY);
        ctx.stroke();
        ctx.fillText(p.s, topX + barPad, baseline);
        x = barEnd + radicalGap;
    });
    const map = new THREE.CanvasTexture(board);
    map.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false }));
    sprite.scale.set(worldH * (width / height), worldH, 1);
    return sprite;
}
function addLabel(parent, text, math, color, worldH = 0.22) {
    const sprite = spriteText(text, color, worldH);
    sprite.position.copy(toThree(math));
    parent.add(sprite);
}
function arrow(parent, start, end, color) {
    const s = toThree(start);
    const e = toThree(end);
    const dir = e.clone().sub(s);
    const len = dir.length();
    if (len < 1e-6) return;
    parent.add(new THREE.ArrowHelper(dir.normalize(), s, len, color, 0.16, 0.09));
}
function disposeObject(obj) {
    obj.traverse((node) => {
        if (node.geometry) node.geometry.dispose();
        if (node.material) {
            const mats = Array.isArray(node.material) ? node.material : [node.material];
            mats.forEach((m) => {
                if (m.map) m.map.dispose();
                m.dispose();
            });
        }
    });
}
function empty(obj) {
    while (obj.children.length) {
        const ch = obj.children[0];
        obj.remove(ch);
        disposeObject(ch);
    }
}
function mid(a, b, lift = [0, 0, 0]) {
    return [
        (a[0] + b[0]) / 2 + lift[0],
        (a[1] + b[1]) / 2 + lift[1],
        (a[2] + b[2]) / 2 + lift[2]
    ];
}
function add(a, b) {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function scale(a, k) {
    return [a[0] * k, a[1] * k, a[2] * k];
}
function applyCabinet(camera) {
    camera.updateProjectionMatrix();
    const e = camera.projectionMatrix.elements;
    const k = -CABINET_K;
    const dist = camera.position.z;
    e[8] = e[0] * k;
    e[9] = e[5] * k;
    e[12] += e[0] * k * dist;
    e[13] += e[5] * k * dist;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

function drawPyramidSkeleton(parent) {
    polygon(parent, [A, B, C, D], 0.07);
    // 底面：HC、HB 是坐标轴方向，BC 前缘实线；AD 与部分底边虚线
    line(parent, B, C, EDGE);
    line(parent, C, D, EDGE);
    line(parent, D, A, EDGE, true);
    line(parent, A, B, EDGE);
    // 侧棱
    line(parent, P, A, EDGE, true);
    line(parent, P, B, EDGE);
    line(parent, P, C, EDGE);
    line(parent, P, D, EDGE);
    // 高与轴上辅助
    line(parent, P, H, EDGE, true);
    line(parent, H, B, EDGE);
    line(parent, H, C, EDGE);
}

/**
 * 第（2）问立体图。第（1）问俯视图用 JSXGraph，不走这里。
 * @param {{
 *   rootId: string, canvasId: string, fallbackId: string, shotId: string, noteId: string,
 *   ids: Record<string, string>,
 *   noteText?: string, noteHtml?: string,
 *   eye: number[], at: number[]
 * }} cfg
 */
function mountFigure(cfg) {
    const root = document.getElementById(cfg.rootId);
    const canvas = document.getElementById(cfg.canvasId);
    const fallback = document.getElementById(cfg.fallbackId);
    if (fallback) fallback.remove();
    const noteEl = document.getElementById(cfg.noteId);
    const shotEl = document.getElementById(cfg.shotId);
    const $ = (key) => document.getElementById(cfg.ids[key]);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf5f8fd);

    const persp = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    persp.up.set(0, 1, 0);
    const oblique = new THREE.OrthographicCamera(-5, 5, 4, -4, 0.1, 80);
    oblique.up.set(0, 1, 0);
    oblique.position.set(0, 0, 22);
    oblique.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const controls = new OrbitControls(persp, canvas);
    controls.enableDamping = true;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa8bd, 2.0));
    const light = new THREE.DirectionalLight(0xffffff, 2.1);
    light.position.copy(toThree([5, 6, 8]));
    scene.add(light);

    const group = new THREE.Group();
    const pointGroup = new THREE.Group();
    const vectorGroup = new THREE.Group();
    const normalGroup = new THREE.Group();
    const planeGroup = new THREE.Group();
    scene.add(group, pointGroup, vectorGroup, normalGroup, planeGroup);

    function axisRay(from, to, color) {
        const a = toThree(from);
        const b = toThree(to);
        const dir = b.clone().sub(a);
        const len = dir.length();
        if (len < 1e-6) return;
        scene.add(new THREE.ArrowHelper(dir.normalize(), a, len, color, 0.18, 0.09));
    }
    function axisLine(from, to, color) {
        const geo = new THREE.BufferGeometry().setFromPoints([toThree(from), toThree(to)]);
        scene.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color })));
    }
    axisRay([0, 0, 0], [HALF, 0, 0], AXIS.x);
    axisLine([-HALF, 0, 0], [0, 0, 0], AXIS.x);
    addLabel(scene, 'x', [HALF + 0.35, -0.28, 0.05], '#' + AXIS.x.toString(16).padStart(6, '0'), 0.28);
    axisRay([0, 0, 0], [0, HALF, 0], AXIS.y);
    axisLine([0, -HALF, 0], [0, 0, 0], AXIS.y);
    addLabel(scene, 'y', [0.28, HALF + 0.32, 0.08], '#' + AXIS.y.toString(16).padStart(6, '0'), 0.28);
    axisRay([0, 0, 0], [0, 0, 3.2], AXIS.z);
    addLabel(scene, 'z', [0.24, -0.2, 3.4], '#' + AXIS.z.toString(16).padStart(6, '0'), 0.28);
    const grid = new THREE.GridHelper(GRID_SIZE, 10, 0xb7c3d4, 0xd9e2ee);
    grid.position.y = -0.02;
    scene.add(grid);

    let showBase = true, showVectors = true, showNormals = true, showPlane = true, showLabels = true;
    let viewMode = 'real';

    function buildScene() {
        empty(group);
        empty(pointGroup);
        empty(vectorGroup);
        empty(normalGroup);
        empty(planeGroup);

        drawPyramidSkeleton(group);

        const labels = [
            [A, 'A', [-1.15, 0.55, 0.12]],
            [B, 'B', [-0.35, SQ5 + 0.35, 0.12]],
            [C, 'C', [2 * SQ5 + 0.35, -0.35, 0.12]],
            [D, 'D', [8 * SQ5 / 5 + 0.35, -4 * SQ5 / 5 - 0.35, 0.12]],
            [H, 'H', [0.28, -0.38, 0.1]],
            [P, 'P', [0.28, -0.28, SQ5 + 0.32]],
            [M, 'M', [0.42, SQ5 / 2 + 0.2, SQ5 / 2 + 0.18]]
        ];
        labels.forEach(([pt, name, at]) => {
            dot(pointGroup, pt, name === 'M' ? 0.08 : 0.06);
            addLabel(pointGroup, name, at, name === 'M' ? '#b91c4a' : '#152238', 0.22);
        });

        polygon(planeGroup, [P, B, C], 0.22);
        polygon(planeGroup, [P, B, H], 0.24, 0x7c5cff);
        // 截面 △CMH：PB ⊥ 平面 CMH，∠CMH 即平面角
        polygon(vectorGroup, [C, M, H], 0.42, 0xff7a59);
        line(group, P, B, EDGE);
        line(vectorGroup, C, M, NORMAL);
        line(vectorGroup, H, M, NORMAL);
        line(vectorGroup, C, H, TARGET);
        addLabel(vectorGroup, '∠CMH', mid(C, H, [-0.15, 0.55, 0.55]), '#b91c4a', 0.2);
        addLabel(vectorGroup, 'CM', mid(C, M, [0.2, -0.25, 0.12]), '#b91c4a', 0.16);
        addLabel(vectorGroup, 'HM', mid(H, M, [-0.35, 0.15, 0.12]), '#b91c4a', 0.16);

        // 代数对照：两法向量
        const o1 = mid(P, mid(H, B), [0.2, 0.1, 0.05]);
        const o2 = mid(P, mid(B, C), [0.1, 0.15, 0.1]);
        const tip1 = add(o1, scale(N1_DIR, 1.1));
        const tip2 = add(o2, scale(N2_DIR, 0.55));
        arrow(normalGroup, o1, tip1, NORMAL);
        arrow(normalGroup, o2, tip2, TARGET);
        addLabel(normalGroup, 'n₁', add(tip1, [0.2, 0.08, 0.08]), '#b91c4a', 0.18);
        addLabel(normalGroup, 'n₂', add(tip2, [0.12, 0.08, 0.08]), '#15803d', 0.18);

        addLabel(pointGroup, '平面 PBC', mid(P, C, [0.25, 0.45, 0.1]), '#2457c5', 0.16);
        addLabel(pointGroup, '平面 PBH', mid(P, H, [-0.55, 0.35, 0.08]), '#5b21b6', 0.16);
        addLabel(pointGroup, 'PH=√5', mid(P, H, [0.48, -0.08, 0]), '#475569', 0.17);
        addLabel(pointGroup, '棱 PB', mid(P, B, [0.45, 0.4, 0.1]), '#b45309', 0.17);

        if (noteEl) {
            if (cfg.noteHtml) {
                noteEl.innerHTML = cfg.noteHtml;
                if (window.MathJax && MathJax.typesetPromise) {
                    MathJax.typesetPromise([noteEl]).catch(function () {});
                }
            } else if (cfg.noteText) {
                noteEl.textContent = cfg.noteText;
            }
        }
        applyVis();
    }

    function applyVis() {
        group.visible = showBase;
        pointGroup.visible = true;
        vectorGroup.visible = showVectors;
        normalGroup.visible = showNormals;
        planeGroup.visible = showPlane;
        pointGroup.traverse((o) => { if (o.isSprite) o.visible = showLabels; });
        vectorGroup.traverse((o) => { if (o.isSprite) o.visible = showLabels; });
        normalGroup.traverse((o) => { if (o.isSprite) o.visible = showLabels; });
    }

    function frameScene() {
        persp.up.set(0, 1, 0);
        persp.position.copy(toThree(cfg.eye));
        controls.target.copy(toThree(cfg.at));
        controls.update();
    }

    function frameOblique(w, h) {
        const aspect = Math.max(w, 1) / Math.max(h, 1);
        const needX = 11;
        const needY = 8;
        const viewW = aspect >= needX / needY ? needY * aspect : needX;
        const viewH = viewW / aspect;
        const cx = 1.6;
        const cy = 1.2;
        oblique.left = cx - viewW / 2;
        oblique.right = cx + viewW / 2;
        oblique.top = cy + viewH / 2;
        oblique.bottom = cy - viewH / 2;
        applyCabinet(oblique);
    }

    function resize() {
        const w = root.clientWidth;
        const h = root.clientHeight;
        persp.aspect = w / Math.max(h, 1);
        persp.updateProjectionMatrix();
        frameOblique(w, h);
        renderer.setSize(w, h, false);
    }

    function setView(next) {
        viewMode = next;
        const isReal = next === 'real';
        controls.enabled = isReal;
        controls.enableRotate = isReal;
        controls.enableZoom = isReal;
        controls.enablePan = isReal;
        $('real').classList.toggle('active', isReal);
        $('paper').classList.toggle('active', next === 'paper');
    }

    function sync() {
        group.visible = showBase;
        vectorGroup.visible = showVectors;
        normalGroup.visible = showNormals;
        planeGroup.visible = showPlane;
        const allOn = showBase && showVectors && showNormals && showPlane;
        ['all', 'base', 'vectors', 'normals', 'plane'].forEach((key) => {
            const el = $(key);
            if (el) el.classList.remove('active');
        });
        if (allOn) $('all').classList.add('active');
        if ($('base')) $('base').classList.toggle('active', showBase);
        if ($('vectors')) $('vectors').classList.toggle('active', showVectors);
        if ($('normals')) $('normals').classList.toggle('active', showNormals);
        if ($('plane')) $('plane').classList.toggle('active', showPlane);
    }

    $('real').onclick = () => setView('real');
    $('paper').onclick = () => setView('paper');
    $('all').onclick = () => {
        showBase = true;
        showVectors = true;
        showNormals = true;
        showPlane = true;
        applyVis();
        sync();
    };
    $('base').onclick = () => {
        showBase = !showBase;
        group.visible = showBase;
        sync();
    };
    $('vectors').onclick = () => {
        showVectors = !showVectors;
        vectorGroup.visible = showVectors;
        sync();
    };
    if ($('normals')) {
        $('normals').onclick = () => {
            showNormals = !showNormals;
            normalGroup.visible = showNormals;
            sync();
        };
    }
    $('plane').onclick = () => {
        showPlane = !showPlane;
        planeGroup.visible = showPlane;
        sync();
    };
    $('labels').onclick = () => {
        showLabels = !showLabels;
        applyVis();
        $('labels').textContent = showLabels ? '隐藏标注' : '显示标注';
    };
    $('reset').onclick = () => frameScene();

    window.addEventListener('resize', resize);
    buildScene();
    resize();
    frameScene();
    setView('real');
    sync();

    function activeCamera() {
        return viewMode === 'real' ? persp : oblique;
    }
    function snapshotForPrint() {
        renderer.render(scene, activeCamera());
        if (shotEl) shotEl.src = canvas.toDataURL('image/png');
    }
    window.addEventListener('beforeprint', snapshotForPrint);

    function animate() {
        requestAnimationFrame(animate);
        if (viewMode === 'real') controls.update();
        renderer.render(scene, activeCamera());
    }
    animate();

    return { scene, oblique, resize };
}

const fig2 = mountFigure({
    rootId: 'view2',
    canvasId: 'canvas2',
    fallbackId: 'viewFallback2',
    shotId: 'viewShot2',
    noteId: 'viewNote2',
    noteHtml: '第（2）问：几何主线看 \\(\\triangle CMH\\)；代数对照看法向量 \\(\\vec n_1\\)、\\(\\vec n_2\\)。',
    eye: [2.4, -7.8, 5.3],
    at: [1.5, 0.75, 0.95],
    ids: {
        real: 'real2', paper: 'paper2',
        all: 'all2', base: 'base2', vectors: 'vectors2',
        normals: 'normals2', plane: 'plane2', labels: 'labels2', reset: 'reset2'
    }
});

(function measureCabinet() {
    const oblique = fig2.oblique;
    oblique.updateMatrixWorld(true);
    const project = (math) => toThree(math).clone().project(oblique);
    const O = project([0, 0, 0]);
    const X = project([1, 0, 0]);
    const Y = project([0, 1, 0]);
    const Z = project([0, 0, 1]);
    const sx = (oblique.right - oblique.left) / 2;
    const sy = (oblique.top - oblique.bottom) / 2;
    const screen = (from, to) => [(to.x - from.x) * sx, (to.y - from.y) * sy];
    const ab = screen(O, X);
    const ay = screen(O, Y);
    const az = screen(O, Z);
    const angle = Math.atan2(ay[1], ay[0]) * 180 / Math.PI;
    const ok = ab[0] > 0 && Math.abs(ab[1]) < 1e-3
        && az[1] > 0 && Math.abs(az[0]) < 1e-3
        && Math.abs(angle - 45) < 0.5
        && ay[0] > 0 && ay[1] > 0;
    const cabinetCheck = { ok, angle, ab, ay, az };
    window.__cabinetCheck = cabinetCheck;
    if (!ok) console.warn('斜二测校验未通过', cabinetCheck);
})();
