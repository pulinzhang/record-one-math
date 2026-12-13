import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 数学 [x, y, z] → Three.js。取 −y 保持右手系。
const toThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const CABINET_K = Math.SQRT2 / 4;

const EDGE = 0x3a4460;
const PLANE = 0x4f7cff;
const TARGET = 0x3ddc84;
const NORMAL = 0xff4d6d;
const AXIS = { x: 0xff2d2d, y: 0x1faa4a, z: 0x2f6bff };

const SQ2 = Math.SQRT2;
const SQ3 = Math.sqrt(3);

// 球心 O 为原点；AD 沿 +x，AB 沿 −y；P,B,C,D 在球 x²+y²+z²=3 上。
const O = [0, 0, 0];
const A = [-1, 0, 0];
const B = [-1, -SQ2, 0];
const C = [1, -SQ2, 0];
const D = [SQ3, 0, 0];
const P = [-1, 0, SQ2];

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
function dot(parent, p, r = 0.055) {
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
        else contentW += 28 + barPad + ctx.measureText(p.s).width + 4;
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
    light.position.copy(toThree([4, 5, 7]));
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
        scene.add(new THREE.ArrowHelper(dir.normalize(), a, len, color, 0.16, 0.08));
    }
    function axisLine(from, to, color) {
        const geo = new THREE.BufferGeometry().setFromPoints([toThree(from), toThree(to)]);
        scene.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color })));
    }
    // 数学轴：+x = AD 正向，+y = AB 反向，+z = AP 正向。AB 本身沿 −y。
    axisRay([0, 0, 0], [HALF, 0, 0], AXIS.x);
    axisLine([-HALF, 0, 0], [0, 0, 0], AXIS.x);
    addLabel(scene, 'x(AD)', [HALF + 0.55, -0.28, 0.05], '#' + AXIS.x.toString(16).padStart(6, '0'), 0.22);
    axisRay([0, 0, 0], [0, HALF, 0], AXIS.y);
    axisLine([0, -HALF, 0], [0, 0, 0], AXIS.y);
    addLabel(scene, 'y(AB反向)', [0.55, HALF + 0.35, 0.06], '#' + AXIS.y.toString(16).padStart(6, '0'), 0.2);
    axisRay([0, 0, 0], [0, 0, 3.2], AXIS.z);
    addLabel(scene, 'z(AP)', [0.35, -0.2, 3.35], '#' + AXIS.z.toString(16).padStart(6, '0'), 0.22);
    const grid = new THREE.GridHelper(GRID_SIZE, 8, 0xb7c3d4, 0xd9e2ee);
    grid.position.y = -0.02;
    scene.add(grid);

    let showBase = true, showVectors = true, showPlane = true, showLabels = true;
    let viewMode = 'real';

    function buildScene() {
        empty(group);
        empty(pointGroup);
        empty(vectorGroup);
        empty(planeGroup);

        polygon(group, [A, B, C, D], 0.1);
        line(group, A, B, EDGE);
        line(group, B, C, EDGE);
        line(group, C, D, EDGE);
        line(group, D, A, EDGE);
        line(group, A, C, EDGE, true);
        line(group, P, A, EDGE, true);
        line(group, P, B, EDGE);
        line(group, P, C, EDGE);
        line(group, P, D, EDGE);

        [
            [A, 'A', [-1.28, 0.22, 0.1]],
            [B, 'B', [-1.28, -SQ2 - 0.22, 0.1]],
            [C, 'C', [1.22, -SQ2 - 0.22, 0.1]],
            [D, 'D', [SQ3 + 0.22, 0.22, 0.1]],
            [P, 'P', [-1.28, 0.22, SQ2 + 0.18]],
            [O, 'O', [0.28, 0.32, 0.12]]
        ].forEach(([pt, name, at]) => {
            dot(pointGroup, pt, name === 'O' ? 0.07 : 0.055);
            addLabel(pointGroup, name, at, name === 'O' ? '#b91c4a' : '#152238', name === 'O' ? 0.22 : 0.2);
        });

        // 球面（半透明）
        const ball = new THREE.Mesh(
            new THREE.SphereGeometry(SQ3, 36, 24),
            new THREE.MeshStandardMaterial({
                color: 0x4f7cff,
                transparent: true,
                opacity: 0.14,
                depthWrite: false,
                side: THREE.DoubleSide
            })
        );
        ball.position.copy(toThree(O));
        planeGroup.add(ball);

        // AC 与 PO
        line(vectorGroup, A, C, NORMAL);
        line(vectorGroup, P, O, TARGET);
        addLabel(pointGroup, 'AC', mid(A, C, [0.1, -0.28, 0.15]), '#b91c4a', 0.16);
        addLabel(pointGroup, 'PO', mid(P, O, [0.15, 0.28, 0.12]), '#15803d', 0.16);
        addLabel(pointGroup, 'AO=1', mid(A, O, [0, 0.32, 0.08]), '#475569', 0.15);
        addLabel(pointGroup, 'OD=√3', mid(O, D, [0, 0.32, 0.08]), '#475569', 0.15);
        addLabel(pointGroup, 'AD→+x', [1.15, 0.55, 0.08], '#b91c4a', 0.14);
        addLabel(pointGroup, 'AB→−y', mid(A, B, [-0.45, 0.05, 0.08]), '#15803d', 0.14);
        addLabel(pointGroup, 'R=√3', [1.35, -1.55, 1.15], '#2457c5', 0.15);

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
        const needY = 6.6;
        const viewW = aspect >= needX / needY ? needY * aspect : needX;
        const viewH = viewW / aspect;
        const cx = 0.9;
        const cy = 1.35;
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

const fig = mountFigure({
    rootId: 'view2',
    canvasId: 'canvas2',
    fallbackId: 'viewFallback2',
    shotId: 'viewShot2',
    noteId: 'viewNote2',
    noteHtml: '原点在球心 \\(O\\)。红轴 \\(+x\\) 沿 \\(AD\\)；绿轴 \\(+y\\) 是 \\(AB\\) 的反向（故 \\(AB\\) 沿 \\(-y\\)，\\(B,C\\) 在 \\(-y\\) 一侧）；蓝轴 \\(+z\\) 沿 \\(AP\\)。',
    eye: [1.6, -5.6, 3.6],
    at: [0.35, -0.55, 0.5],
    ids: {
        real: 'real2', paper: 'paper2',
        all: 'all2', base: 'base2', vectors: 'vectors2',
        plane: 'plane2', labels: 'labels2', reset: 'reset2'
    }
});

(function measureCabinet() {
    const oblique = fig.oblique;
    oblique.updateMatrixWorld(true);
    const project = (math) => toThree(math).clone().project(oblique);
    const Oo = project([0, 0, 0]);
    const X = project([1, 0, 0]);
    const Y = project([0, 1, 0]);
    const Z = project([0, 0, 1]);
    const sx = (oblique.right - oblique.left) / 2;
    const sy = (oblique.top - oblique.bottom) / 2;
    const screen = (from, to) => [(to.x - from.x) * sx, (to.y - from.y) * sy];
    const ab = screen(Oo, X);
    const ay = screen(Oo, Y);
    const az = screen(Oo, Z);
    const angle = Math.atan2(ay[1], ay[0]) * 180 / Math.PI;
    const ok = ab[0] > 0 && Math.abs(ab[1]) < 1e-3
        && az[1] > 0 && Math.abs(az[0]) < 1e-3
        && Math.abs(angle - 45) < 0.5
        && ay[0] > 0 && ay[1] > 0;
    window.__cabinetCheck = { ok, angle, ab, ay, az };
    if (!ok) console.warn('斜二测校验未通过', window.__cabinetCheck);
})();
