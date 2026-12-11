import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 数学 [x, y, z]（x 右，y 后，z 上）→ Three.js（y 朝上）。取 −y 保持右手系，象限逆时针。
const toThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const CABINET_K = Math.SQRT2 / 4;

const EDGE = 0x3a4460;
const PLANE = 0x4f7cff;
const TARGET = 0x3ddc84;
const NORMAL = 0xff4d6d;
const IN_PLANE = 0xffb84d;
const AXIS = { x: 0xff2d2d, y: 0x1faa4a, z: 0x2f6bff };

const A = [0, 0, 0];
const B = [2, 0, 0];
const C = [2, 2, 0];
const A1 = [0, 0, 2];
const B1 = [2, 0, 2];
const C1 = [2, 2, 2];
const D = [1, 1, 1];
const H = [1, 0, 1]; // A 到平面 A1BC 的垂足
// A、C 到 BD 的公共垂足：BF = 2√3/3，BD = √3，故 F = B + (2/3)(D−B)
const F = [4 / 3, 2 / 3, 2 / 3];

const GRID_SIZE = 8;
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
/** 把「√3」「2√2」拆成普通字与根号段；画布上画出带横线的根号，不用裸 √。 */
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

function drawPrismSkeleton(parent) {
    polygon(parent, [A, B, C], 0.08);
    polygon(parent, [A1, B1, C1], 0.06);
    // 底面
    line(parent, A, B, EDGE);
    line(parent, B, C, EDGE);
    line(parent, C, A, EDGE, true);
    // 顶面
    line(parent, A1, B1, EDGE);
    line(parent, B1, C1, EDGE);
    line(parent, C1, A1, EDGE);
    // 侧棱
    line(parent, A, A1, EDGE);
    line(parent, B, B1, EDGE);
    line(parent, C, C1, EDGE);
}

/**
 * @param {{
 *   rootId: string, canvasId: string, fallbackId: string, shotId: string, noteId: string,
 *   mode: 1|2,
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
    const oblique = new THREE.OrthographicCamera(-4, 4, 3, -3, 0.1, 80);
    oblique.up.set(0, 1, 0);
    oblique.position.set(0, 0, 20);
    oblique.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const controls = new OrbitControls(persp, canvas);
    controls.enableDamping = true;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa8bd, 2.0));
    const light = new THREE.DirectionalLight(0xffffff, 2.1);
    light.position.copy(toThree([4, 6, 8]));
    scene.add(light);

    const group = new THREE.Group();
    const pointGroup = new THREE.Group();
    const vectorGroup = new THREE.Group();
    const planeGroup = new THREE.Group();
    scene.add(group, pointGroup, vectorGroup, planeGroup);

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
    addLabel(scene, 'x', [HALF + 0.3, -0.25, 0.05], '#' + AXIS.x.toString(16).padStart(6, '0'), 0.28);
    axisRay([0, 0, 0], [0, HALF, 0], AXIS.y);
    axisLine([0, -HALF, 0], [0, 0, 0], AXIS.y);
    addLabel(scene, 'y', [0.25, HALF + 0.3, 0.08], '#' + AXIS.y.toString(16).padStart(6, '0'), 0.28);
    axisRay([0, 0, 0], [0, 0, 2.9], AXIS.z);
    addLabel(scene, 'z', [0.22, -0.18, 3.1], '#' + AXIS.z.toString(16).padStart(6, '0'), 0.28);
    const grid = new THREE.GridHelper(GRID_SIZE, 8, 0xb7c3d4, 0xd9e2ee);
    grid.position.y = -0.02;
    scene.add(grid);

    // 象限标注
    addLabel(scene, 'Ⅰ', [1.4, 1.4, 0.02], '#94a3b8', 0.2);
    addLabel(scene, 'Ⅱ', [-1.4, 1.4, 0.02], '#94a3b8', 0.2);
    addLabel(scene, 'Ⅲ', [-1.4, -1.4, 0.02], '#94a3b8', 0.2);
    addLabel(scene, 'Ⅳ', [1.4, -1.4, 0.02], '#94a3b8', 0.2);

    let showBase = true, showVectors = true, showPlane = true, showLabels = true;
    let viewMode = 'real';

    function buildScene() {
        empty(group);
        empty(pointGroup);
        empty(vectorGroup);
        empty(planeGroup);

        drawPrismSkeleton(group);

        const labels = [
            [A, 'A', [-0.22, -0.2, 0.08]],
            [B, 'B', [2.2, -0.2, 0.08]],
            [C, 'C', [2.22, 2.18, 0.1]],
            [A1, 'A₁', [-0.28, 0.06, 2.18]],
            [B1, 'B₁', [2.2, -0.18, 2.18]],
            [C1, 'C₁', [2.2, 2.18, 2.18]]
        ];
        labels.forEach(([pt, name, at]) => {
            dot(pointGroup, pt);
            addLabel(pointGroup, name, at, '#152238', 0.22);
        });

        // 斜面关键棱
        line(group, A1, B, EDGE);
        line(group, A1, C, EDGE);

        if (cfg.mode === 1) {
            polygon(planeGroup, [A1, B, C], 0.28);
            // 四面体辅助棱
            line(group, A, B, TARGET);
            line(group, A, C, TARGET, true);
            line(group, A, A1, TARGET);
            // 垂线段 AH
            line(vectorGroup, A, H, NORMAL);
            arrow(vectorGroup, A, H, NORMAL);
            dot(pointGroup, H, 0.05);
            addLabel(pointGroup, 'H', [1.18, -0.18, 1.1], '#b91c4a', 0.2);
            addLabel(pointGroup, 'd', mid(A, H, [-0.28, 0.08, 0.08]), '#b91c4a', 0.18);
            addLabel(pointGroup, '平面 A₁BC', mid(A1, C, [0.15, 0.35, 0.1]), '#2457c5', 0.18);
        } else {
            dot(pointGroup, D);
            addLabel(pointGroup, 'D', [0.72, 1.22, 1.18], '#152238', 0.22);
            line(group, A, D, EDGE);
            line(group, B, D, EDGE);
            line(group, C, D, EDGE);
            // 公共垂足 F：AF⊥BD、CF⊥BD，平面角 ∠AFC
            line(group, A, F, NORMAL);
            line(group, C, F, NORMAL);
            polygon(planeGroup, [A, F, C], 0.28, 0xf59e0b);
            dot(pointGroup, F, 0.055);
            addLabel(pointGroup, 'F', [1.52, 0.52, 0.88], '#b91c4a', 0.2);
            polygon(planeGroup, [A, B, D], 0.26);
            polygon(planeGroup, [C, B, D], 0.3, 0x7c5cff);
            // 法向量：n_ABD ∥ (0,-1,1)，n_CBD ∥ (1,0,1)
            const o1 = mid(A, B, [0, 0.15, 0.35]);
            const o2 = mid(C, B, [0.15, 0.15, 0.35]);
            arrow(vectorGroup, o1, [o1[0], o1[1] - 0.9, o1[2] + 0.9], NORMAL);
            arrow(vectorGroup, o2, [o2[0] + 0.9, o2[1], o2[2] + 0.9], TARGET);
            addLabel(pointGroup, 'n₁', [o1[0] + 0.1, o1[1] - 1.0, o1[2] + 1.0], '#b91c4a', 0.18);
            addLabel(pointGroup, 'n₂', [o2[0] + 1.05, o2[1] + 0.05, o2[2] + 1.0], '#15803d', 0.18);
            // 关键线段长度（立方体一角边长 2；中线 √3；面对角线 2√2）
            const len = '#475569';
            addLabel(pointGroup, 'AB=2', mid(A, B, [0, -0.28, 0.06]), len, 0.17);
            addLabel(pointGroup, 'BC=2', mid(B, C, [0.32, 0.02, 0.06]), len, 0.17);
            addLabel(pointGroup, 'AA₁=2', mid(A, A1, [-0.38, 0.06, 0]), len, 0.17);
            addLabel(pointGroup, 'BB₁=2', mid(B, B1, [0.38, -0.06, 0]), len, 0.17);
            addLabel(pointGroup, 'AD=√3', mid(A, D, [-0.32, 0.06, 0.12]), len, 0.17);
            addLabel(pointGroup, 'BD=√3', mid(B, D, [0.28, -0.14, 0.1]), len, 0.17);
            addLabel(pointGroup, 'CD=√3', mid(C, D, [0.28, 0.22, 0.1]), len, 0.17);
            addLabel(pointGroup, 'AC=2√2', mid(A, C, [0.05, 0.05, 0.22]), len, 0.17);
            addLabel(pointGroup, 'A₁B=2√2', mid(A1, B, [-0.2, -0.22, 0.08]), len, 0.17);
            addLabel(pointGroup, 'A₁C=2√3', mid(A1, C, [0.22, 0.32, 0.12]), len, 0.17);
        }

        if (noteEl) {
            // 旁注必须走 MathJax（带根号横线）；禁止 textContent 冲掉 \(\sqrt{\ }\)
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
        planeGroup.visible = showPlane;
        pointGroup.traverse((o) => { if (o.isSprite) o.visible = showLabels; });
    }

    function frameScene() {
        persp.up.set(0, 1, 0);
        persp.position.copy(toThree(cfg.eye));
        controls.target.copy(toThree(cfg.at));
        controls.update();
    }

    function frameOblique(w, h) {
        const aspect = Math.max(w, 1) / Math.max(h, 1);
        const needX = 7.2;
        const needY = 6.8;
        const viewW = aspect >= needX / needY ? needY * aspect : needX;
        const viewH = viewW / aspect;
        const cx = 1.35;
        const cy = 1.7;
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
        planeGroup.visible = showPlane;
        ['all', 'base', 'vectors', 'plane'].forEach((key) => {
            const el = $(key);
            if (el) el.classList.remove('active');
        });
        $('all').classList.add('active');
    }

    $('real').onclick = () => setView('real');
    $('paper').onclick = () => setView('paper');
    $('all').onclick = () => {
        showBase = true;
        showVectors = true;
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

const fig1 = mountFigure({
    rootId: 'view1',
    canvasId: 'canvas1',
    fallbackId: 'viewFallback1',
    shotId: 'viewShot1',
    noteId: 'viewNote1',
    mode: 1,
    noteText: '第（1）问：四面体 A-A₁BC。高亮平面 A₁BC，垂线段 AH 是点面距。',
    eye: [1.4, -6.2, 4.6],
    at: [1.0, 0.7, 0.85],
    ids: {
        real: 'real1', paper: 'paper1',
        all: 'all1', base: 'base1', vectors: 'vectors1',
        plane: 'plane1', labels: 'labels1', reset: 'reset1'
    }
});

mountFigure({
    rootId: 'view2',
    canvasId: 'canvas2',
    fallbackId: 'viewFallback2',
    shotId: 'viewShot2',
    noteId: 'viewNote2',
    mode: 2,
    noteHtml: '第（2）问：\\(D\\) 是 \\(A_1C\\) 中点。\\(F\\) 是 \\(A\\)、\\(C\\) 到 \\(BD\\) 的公共垂足；\\(\\angle AFC\\) 是二面角的平面角。',
    eye: [1.6, -6.0, 4.4],
    at: [1.1, 0.85, 0.9],
    ids: {
        real: 'real2', paper: 'paper2',
        all: 'all2', base: 'base2', vectors: 'vectors2',
        plane: 'plane2', labels: 'labels2', reset: 'reset2'
    }
});

(function measureCabinet() {
    const oblique = fig1.oblique;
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
