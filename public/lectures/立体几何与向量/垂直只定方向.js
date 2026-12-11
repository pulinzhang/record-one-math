import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 数学 [x, y, z]（x 右，y 后，z 上）→ Three.js（y 朝上）。取 −y 保持右手系，象限逆时针。
const toThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
// 斜二测：y 轴右上 45°，沿 y 的长度是实长的一半。
const CABINET_K = Math.SQRT2 / 4;

const EDGE = 0x3a4460;
const PLANE = 0x4f7cff;
const TARGET = 0x3ddc84;
const IN_PLANE = 0xffb84d;
const ROOF = 0xb07a4a;
const ROOF_HI = 0x4f7cff;
const WALL = 0xd8dee8;
const AXIS = { x: 0xff2d2d, y: 0x1faa4a, z: 0x2f6bff };

const A = [0, 0, 0];
const B = [Math.sqrt(3), 0, 0];
const C = [Math.sqrt(3), 1, 0];
const P = [0, 0, 2];
const D1 = [0, 1, 0];
const D2 = [Math.sqrt(3) / 2, 1.5, 0];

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
function lineAt(parent, a, b, color) {
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    parent.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color })));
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
function dot(parent, p) {
    const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 20, 14),
        new THREE.MeshStandardMaterial({ color: 0x172033, roughness: 0.45 })
    );
    mesh.position.copy(toThree(p));
    parent.add(mesh);
}
/** 把「√3」拆成普通字与根号段；画布上画出带横线的根号，不用裸 √。 */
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
function setNote(el, html, plain) {
    if (!el) return;
    if (html) {
        el.innerHTML = html;
        if (window.MathJax && MathJax.typesetPromise) {
            MathJax.typesetPromise([el]).catch(function () {});
        }
    } else if (plain) {
        el.textContent = plain;
    }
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
function rightAngle(parent, corner, dir1, dir2, size) {
    const u = toThree(dir1).normalize().multiplyScalar(size);
    const v = toThree(dir2).normalize().multiplyScalar(size);
    const o = toThree(corner);
    const p1 = o.clone().add(u);
    const p2 = p1.clone().add(v);
    const p3 = o.clone().add(v);
    lineAt(parent, p1, p2, 0x172033);
    lineAt(parent, p2, p3, 0x172033);
}
function sub(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function mid(a, b, lift) {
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

/**
 * @param {{
 *   rootId: string, canvasId: string, fallbackId: string, shotId: string, noteId: string,
 *   mode: 1|2, hasRoof?: boolean,
 *   ids: Record<string, string>,
 *   noteText?: string, noteHtml?: string, planeLabel: string,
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
    const roofGroup = new THREE.Group();
    roofGroup.visible = false;
    scene.add(group, pointGroup, vectorGroup, planeGroup, roofGroup);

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

    const D = cfg.mode === 2 ? D2 : D1;
    let showBase = true, showVectors = true, showPlane = true, showLabels = true;
    let showRoof = false;
    let viewMode = 'real';

    function buildPyramid() {
        empty(group);
        empty(pointGroup);
        empty(vectorGroup);
        empty(planeGroup);
        polygon(group, [A, B, C, D], 0.08);
        polygon(group, [P, A, B], 0.08);
        polygon(group, [P, B, C], 0.08);
        polygon(group, [P, C, D], 0.08);
        polygon(group, [P, D, A], 0.08);
        line(group, A, B, EDGE);
        line(group, B, C, EDGE);
        line(group, C, D, EDGE, true);
        line(group, D, A, EDGE, true);
        line(group, P, A, EDGE);
        line(group, P, B, EDGE);
        line(group, P, C, EDGE);
        line(group, P, D, EDGE);
        line(group, A, C, EDGE, true);
        rightAngle(group, B, [-1, 0, 0], [0, 1, 0], 0.13);
        [
            [A, 'A', [-0.18, -0.16, 0.06]],
            [B, 'B', [Math.sqrt(3) + 0.16, -0.16, 0.06]],
            [C, 'C', [Math.sqrt(3) + 0.18, 1.18, 0.08]],
            [P, 'P', [-0.16, 0.04, 2.16]]
        ].forEach(([pt, name, at]) => {
            dot(pointGroup, pt);
            addLabel(pointGroup, name, at, '#152238', 0.22);
        });
        dot(pointGroup, D);
        addLabel(pointGroup, 'AB=√3', mid(A, B, [0, -0.22, 0.04]), '#475569', 0.18);
        addLabel(pointGroup, 'BC=1', mid(B, C, [0.32, 0, 0.08]), '#475569', 0.18);
        addLabel(pointGroup, 'PA=2', mid(P, A, [-0.28, 0.06, 0]), '#475569', 0.18);
        addLabel(pointGroup, 'AC=2', mid(A, C, [0, 0, 0.18]), '#475569', 0.18);

        if (cfg.mode === 2) {
            addLabel(pointGroup, 'D', [D[0] - 0.12, D[1] + 0.14, 0.08], '#152238', 0.22);
            rightAngle(group, D, sub(A, D), sub(C, D), 0.16);
            addLabel(pointGroup, 'AD=√3', mid(A, D, [-0.28, 0.04, 0.1]), '#475569', 0.18);
            addLabel(pointGroup, 'DC=1', mid(D, C, [0, 0.28, 0.08]), '#475569', 0.18);
            polygon(planeGroup, [A, C, P], 0.2);
            polygon(planeGroup, [C, D, P], 0.28);
            arrow(vectorGroup, A, D, TARGET);
            arrow(vectorGroup, D, C, IN_PLANE);
        } else {
            addLabel(pointGroup, 'D', [-0.18, 1.16, 0.08], '#152238', 0.22);
            rightAngle(group, D, [0, -1, 0], [1, 0, 0], 0.13);
            addLabel(pointGroup, 'AD=1', mid(A, D, [-0.28, 0.04, 0.08]), '#475569', 0.18);
            polygon(planeGroup, [P, B, C], 0.2);
            arrow(vectorGroup, A, D, TARGET);
            arrow(vectorGroup, P, B, TARGET);
            arrow(vectorGroup, B, C, IN_PLANE);
        }
        setNote(noteEl, cfg.noteHtml, cfg.noteText);
        applyVis();
    }

    function buildRoof() {
        empty(roofGroup);
        const bx = Math.sqrt(3);
        const by = 1;
        const peak = [0, 0, 2];
        const wallH = -1.15;
        const NE = [bx, by, 0];
        const NW = [-bx, by, 0];
        const SW = [-bx, -by, 0];
        const SE = [bx, -by, 0];
        const N = [0, by, 0];
        const E = [bx, 0, 0];
        const S = [0, -by, 0];
        const W = [-bx, 0, 0];
        [
            [peak, NE, NW],
            [peak, NW, SW],
            [peak, SW, SE],
            [peak, SE, NE]
        ].forEach((face) => polygon(roofGroup, face, 0.42, ROOF));
        polygon(roofGroup, [peak, A, E], 0.34, ROOF_HI);
        polygon(roofGroup, [peak, E, NE], 0.34, ROOF_HI);
        polygon(roofGroup, [peak, NE, N], 0.34, ROOF_HI);
        polygon(roofGroup, [peak, N, A], 0.34, ROOF_HI);
        line(roofGroup, A, E, 0x2457c5);
        line(roofGroup, E, NE, 0x2457c5);
        line(roofGroup, NE, N, 0x2457c5);
        line(roofGroup, N, A, 0x2457c5);
        [NE, NW, SW, SE, N, E, S, W].forEach((q) => line(roofGroup, peak, q, EDGE));
        line(roofGroup, NE, NW, EDGE);
        line(roofGroup, NW, SW, EDGE);
        line(roofGroup, SW, SE, EDGE);
        line(roofGroup, SE, NE, EDGE);
        const top = [NE, NW, SW, SE];
        const bot = top.map(([x, y]) => [x, y, wallH]);
        for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4;
            polygon(roofGroup, [top[i], top[j], bot[j], bot[i]], 0.35, WALL);
            line(roofGroup, top[i], top[j], EDGE);
            line(roofGroup, bot[i], bot[j], EDGE);
            line(roofGroup, top[i], bot[i], EDGE);
        }
        polygon(roofGroup, bot, 0.25, 0xc5ccd8);
        dot(roofGroup, A);
        dot(roofGroup, peak);
        addLabel(roofGroup, 'A', [-0.22, -0.18, 0.08], '#152238', 0.22);
        addLabel(roofGroup, 'P', [-0.2, 0.06, 2.2], '#152238', 0.22);
        addLabel(roofGroup, '题目的 1/4', [bx * 0.55, by * 0.55, 0.9], '#2457c5', 0.2);
        addLabel(roofGroup, '完整房顶', [0.15, -by - 0.35, 1.1], '#6b4a2e', 0.22);
    }

    function applyVis() {
        if (showRoof) {
            roofGroup.visible = true;
            group.visible = false;
            pointGroup.visible = false;
            vectorGroup.visible = false;
            planeGroup.visible = false;
            return;
        }
        roofGroup.visible = false;
        group.visible = showBase;
        pointGroup.visible = true;
        vectorGroup.visible = showVectors;
        planeGroup.visible = showPlane;
        pointGroup.traverse((o) => { if (o.isSprite) o.visible = showLabels; });
    }

    function framePyramid() {
        persp.up.set(0, 1, 0);
        persp.position.copy(toThree(cfg.eye));
        controls.target.copy(toThree(cfg.at));
        controls.update();
    }

    function setRoofMode(on) {
        if (!cfg.hasRoof) return;
        showRoof = on;
        const roofBtn = $('roof');
        if (roofBtn) roofBtn.classList.toggle('active', on);
        if (on) {
            buildRoof();
            setView('real');
            persp.position.copy(toThree([3.6, -6.2, 3.8]));
            controls.target.copy(toThree([0.2, 0.1, 0.4]));
            controls.update();
            setNote(
                noteEl,
                '完整房顶：\\(A\\) 是底面中心，\\(P\\) 在正上方。蓝色高亮是题目里的那 \\(\\dfrac{1}{4}\\)；可旋转查看。出题人的来路就是这座屋顶。'
            );
        } else {
            buildPyramid();
            framePyramid();
        }
        applyVis();
    }

    function frameOblique(w, h) {
        const aspect = Math.max(w, 1) / Math.max(h, 1);
        const needX = 6.6;
        const needY = 6.4;
        const viewW = aspect >= needX / needY ? needY * aspect : needX;
        const viewH = viewW / aspect;
        const cx = cfg.mode === 2 ? 1.1 : 1.35;
        const cy = cfg.mode === 2 ? 1.55 : 1.5;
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
        if (!showRoof) {
            group.visible = showBase;
            vectorGroup.visible = showVectors;
            planeGroup.visible = showPlane;
        }
        ['all', 'base', 'vectors', 'plane'].forEach((key) => {
            const el = $(key);
            if (el) el.classList.remove('active');
        });
        $('all').classList.add('active');
    }

    $('real').onclick = () => setView('real');
    $('paper').onclick = () => setView('paper');
    if (cfg.hasRoof && $('roof')) {
        $('roof').onclick = () => setRoofMode(!showRoof);
    }
    $('all').onclick = () => {
        if (showRoof) setRoofMode(false);
        showBase = true;
        showVectors = true;
        showPlane = true;
        applyVis();
        sync();
    };
    $('base').onclick = () => {
        if (showRoof) setRoofMode(false);
        showBase = !showBase;
        group.visible = showBase;
        sync();
    };
    $('vectors').onclick = () => {
        if (showRoof) setRoofMode(false);
        showVectors = !showVectors;
        vectorGroup.visible = showVectors;
        sync();
    };
    $('plane').onclick = () => {
        if (showRoof) setRoofMode(false);
        showPlane = !showPlane;
        planeGroup.visible = showPlane;
        sync();
    };
    $('labels').onclick = () => {
        showLabels = !showLabels;
        applyVis();
        $('labels').textContent = showLabels ? '隐藏标注' : '显示标注';
    };
    $('reset').onclick = () => {
        if (showRoof) {
            persp.position.copy(toThree([3.6, -6.2, 3.8]));
            controls.target.copy(toThree([0.2, 0.1, 0.4]));
            controls.update();
        } else framePyramid();
    };

    window.addEventListener('resize', resize);
    buildPyramid();
    resize();
    framePyramid();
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
    hasRoof: true,
    noteHtml: '第（1）问：屋顶一块。图上 \\(AD=BC=1\\)，\\(ABCD\\) 是矩形。坐标对照：\\(A\\) 原点，\\(AB\\) 为 \\(x\\) 轴，\\(AD\\) 为 \\(y\\) 轴，\\(AP\\) 为 \\(z\\) 轴。',
    planeLabel: '平面 PBC',
    eye: [1.2, -5.8, 4.5],
    at: [0.85, 0.55, 0.6],
    ids: {
        real: 'real1', paper: 'paper1', roof: 'roof1',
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
    hasRoof: false,
    noteHtml: '第（2）问：\\(AD\\perp DC\\)，\\(D=(\\dfrac{\\sqrt{3}}{2},\\dfrac{3}{2},0)\\)，\\(AD=\\sqrt{3}\\)。高亮平面 \\(ACP\\) 与 \\(CDP\\)。',
    planeLabel: '二面角',
    eye: [1.4, -5.6, 4.3],
    at: [0.95, 0.7, 0.6],
    ids: {
        real: 'real2', paper: 'paper2',
        all: 'all2', base: 'base2', vectors: 'vectors2',
        plane: 'plane2', labels: 'labels2', reset: 'reset2'
    }
});

// 斜二测校验（用第 1 问相机）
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
