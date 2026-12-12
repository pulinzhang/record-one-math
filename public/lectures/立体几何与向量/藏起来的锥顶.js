import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 数学 [x, y, z] → Three.js。取 −y 保持右手系。
const toThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const CABINET_K = Math.SQRT2 / 4;

const EDGE = 0x3a4460;
const PLANE = 0x4f7cff;
const TARGET = 0x3ddc84;
const NORMAL = 0xff4d6d;
const IN_PLANE = 0xffb84d;
const AXIS = { x: 0xff2d2d, y: 0x1faa4a, z: 0x2f6bff };

const SQ2 = Math.SQRT2;
const H2 = SQ2 / 2;

// BC=1；原点 O = 锥顶 S 在底面的射影；OS→+z（过锥顶）。
// 相对初版绕 z 转 180°（x,y → −x,−y），与原题图方位一致：B、C 在近处。
const O = [0, 0, 0];
const S = [0, 0, 2 * SQ2];
const C = [2 * SQ2 - 2, 0, 0];
const A = [2 * SQ2 - 4, 0, 0];
const M = [SQ2 - 2, 0, 0]; // D 在底面的投影
const D = [SQ2 - 2, 0, SQ2];
const B = [3 * H2 - 2, -H2, 0];
const F = [SQ2 - 1, 0, SQ2];
const E = [3 * SQ2 / 4 - 1, -SQ2 / 4, SQ2];

const N_DBC = [-1, 1, -1];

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
function arrow(parent, start, end, color) {
    const s = toThree(start);
    const e = toThree(end);
    const dir = e.clone().sub(s);
    const len = dir.length();
    if (len < 1e-6) return;
    parent.add(new THREE.ArrowHelper(dir.normalize(), s, len, color, 0.14, 0.08));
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

function drawFrustumSkeleton(parent) {
    polygon(parent, [A, B, C], 0.07);
    polygon(parent, [D, E, F], 0.08);
    // 底面
    line(parent, A, B, EDGE);
    line(parent, B, C, EDGE);
    line(parent, C, A, EDGE, true);
    // 顶面
    line(parent, D, E, EDGE);
    line(parent, E, F, EDGE);
    line(parent, F, D, EDGE);
    // 侧棱
    line(parent, A, D, EDGE);
    line(parent, B, E, EDGE);
    line(parent, C, F, EDGE);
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
    light.position.copy(toThree([4, 5, 7]));
    scene.add(light);

    const group = new THREE.Group();
    const pointGroup = new THREE.Group();
    const vectorGroup = new THREE.Group();
    const planeGroup = new THREE.Group();
    const apexGroup = new THREE.Group();
    scene.add(group, pointGroup, vectorGroup, planeGroup, apexGroup);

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
    axisRay([0, 0, 0], [HALF, 0, 0], AXIS.x);
    axisLine([-HALF, 0, 0], [0, 0, 0], AXIS.x);
    addLabel(scene, 'x', [HALF + 0.28, -0.22, 0.05], '#' + AXIS.x.toString(16).padStart(6, '0'), 0.26);
    axisRay([0, 0, 0], [0, HALF, 0], AXIS.y);
    axisLine([0, -HALF, 0], [0, 0, 0], AXIS.y);
    addLabel(scene, 'y', [0.22, HALF + 0.28, 0.06], '#' + AXIS.y.toString(16).padStart(6, '0'), 0.26);
    // z 轴必须过锥顶 S(0,0,2√2)≈(0,0,2.83)，画得比 S 略长
    axisRay([0, 0, 0], [0, 0, 3.4], AXIS.z);
    addLabel(scene, 'z', [0.22, -0.16, 3.55], '#' + AXIS.z.toString(16).padStart(6, '0'), 0.26);
    const grid = new THREE.GridHelper(GRID_SIZE, 8, 0xb7c3d4, 0xd9e2ee);
    grid.position.y = -0.02;
    scene.add(grid);

    let showBase = true, showVectors = true, showPlane = true, showLabels = true, showApex = false;
    let viewMode = 'real';

    function buildScene() {
        empty(group);
        empty(pointGroup);
        empty(vectorGroup);
        empty(planeGroup);
        empty(apexGroup);

        drawFrustumSkeleton(group);

        // 点名贴点：外偏约 0.18–0.22，A/D 偏 −x，C/F 偏 +x，B/E 偏 −y
        const labels = [
            [A, 'A', add(A, [-0.2, 0.18, 0.08])],
            [B, 'B', add(B, [0.16, -0.2, 0.08])],
            [C, 'C', add(C, [0.2, 0.18, 0.08])],
            [D, 'D', add(D, [-0.2, 0.18, 0.12])],
            [E, 'E', add(E, [0.16, -0.2, 0.12])],
            [F, 'F', add(F, [0.2, 0.18, 0.12])]
        ];
        labels.forEach(([pt, name, at]) => {
            dot(pointGroup, pt);
            addLabel(pointGroup, name, at, '#152238', 0.2);
        });

        line(group, D, C, EDGE, true);
        line(group, D, B, EDGE);
        dot(pointGroup, O, 0.04);
        addLabel(pointGroup, 'O', [0.18, 0.28, 0.08], '#64748b', 0.16);

        if (cfg.mode === 1) {
            line(apexGroup, S, A, 0xb07a4a, true);
            line(apexGroup, S, B, 0xb07a4a, true);
            line(apexGroup, S, C, 0xb07a4a, true);
            line(apexGroup, O, S, 0xb07a4a);
            dot(apexGroup, S, 0.065);
            addLabel(apexGroup, 'S', add(S, [0.22, 0.16, 0.16]), '#9a3412', 0.22);
            addLabel(apexGroup, 'z 过锥顶', [0.85, 0.45, 2.05], '#9a3412', 0.15);

            line(vectorGroup, E, F, TARGET);
            line(vectorGroup, B, C, TARGET);
            line(vectorGroup, D, B, NORMAL);
            line(vectorGroup, D, M, IN_PLANE, true);
            line(vectorGroup, M, B, IN_PLANE);
            dot(pointGroup, M, 0.045);
            addLabel(pointGroup, 'M', add(M, [-0.2, -0.22, 0.08]), '#b45309', 0.17);
            polygon(planeGroup, [A, D, F, C], 0.22);
            addLabel(pointGroup, 'EF∥BC', [0.55, -0.85, 1.65], '#15803d', 0.15);
            addLabel(pointGroup, 'DB⊥BC', [-0.95, -0.85, 0.75], '#b91c4a', 0.15);
            addLabel(pointGroup, '铅垂面 ADFC', [0.25, 0.75, 0.85], '#2457c5', 0.14);
        } else {
            polygon(planeGroup, [D, B, C], 0.3);
            line(vectorGroup, D, F, NORMAL);
            line(vectorGroup, A, C, TARGET);
            dot(pointGroup, S, 0.055);
            addLabel(pointGroup, 'S', add(S, [0.22, 0.16, 0.14]), '#9a3412', 0.2);
            const oN = mid(D, mid(B, C), [0.15, -0.35, 0.4]);
            const tip = add(oN, scale(N_DBC, 0.7));
            arrow(vectorGroup, oN, tip, NORMAL);
            addLabel(pointGroup, 'n', add(tip, [-0.18, 0.14, 0.1]), '#b91c4a', 0.18);
            addLabel(pointGroup, 'DF∥AC', [0.15, 0.7, 1.5], '#15803d', 0.15);
            addLabel(pointGroup, '平面 DBC', [-0.7, -0.9, 0.65], '#2457c5', 0.15);
        }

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
        apexGroup.visible = cfg.mode === 1 && showApex;
        pointGroup.traverse((o) => { if (o.isSprite) o.visible = showLabels; });
        apexGroup.traverse((o) => { if (o.isSprite) o.visible = showLabels; });
    }

    function frameScene() {
        persp.up.set(0, 1, 0);
        persp.position.copy(toThree(cfg.eye));
        controls.target.copy(toThree(cfg.at));
        controls.update();
    }

    function frameOblique(w, h) {
        const aspect = Math.max(w, 1) / Math.max(h, 1);
        const needX = 7.5;
        const needY = 6.5;
        const viewW = aspect >= needX / needY ? needY * aspect : needX;
        const viewH = viewW / aspect;
        const cx = 1.0;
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
        ['all', 'base', 'vectors', 'plane'].forEach((key) => {
            const el = $(key);
            if (el) el.classList.remove('active');
        });
        $('all').classList.add('active');
        if (cfg.mode === 1 && $('apex')) {
            $('apex').classList.toggle('active', showApex);
        }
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
    if (cfg.mode === 1 && $('apex')) {
        $('apex').onclick = () => {
            showApex = !showApex;
            apexGroup.visible = showApex;
            sync();
        };
    }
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
    noteText: '第（1）问：z 轴过锥顶 S。可显示侧棱延长；高亮 EF∥BC，以及 DB⊥BC。',
    eye: [0.3, -5.8, 4.4],
    at: [0.1, -0.35, 1.2],
    ids: {
        real: 'real1', paper: 'paper1',
        all: 'all1', base: 'base1', vectors: 'vectors1',
        plane: 'plane1', labels: 'labels1', reset: 'reset1',
        apex: 'apex1'
    }
});

mountFigure({
    rootId: 'view2',
    canvasId: 'canvas2',
    fallbackId: 'viewFallback2',
    shotId: 'viewShot2',
    noteId: 'viewNote2',
    mode: 2,
    noteHtml: '第（2）问：\\(DF\\parallel AC\\)。\\(z\\) 轴过锥顶 \\(S\\)；图上画出平面 \\(DBC\\) 与法向量 \\(\\vec n\\)。',
    eye: [0.4, -5.5, 4.2],
    at: [0.15, -0.35, 1.1],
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
    window.__cabinetCheck = { ok, angle, ab, ay, az };
    if (!ok) console.warn('斜二测校验未通过', window.__cabinetCheck);
})();
