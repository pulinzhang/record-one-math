import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 数学 [x, y, z]（x 右，y 后，z 上）→ Three.js（y 朝上）。取 −y 保持右手系，象限逆时针。
const toThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
// 斜二测：y 轴右上 45°，沿 y 的长度是实长的一半。
const CABINET_K = Math.SQRT2 / 4;
// 第（1）问 AD 长度未定；图上取 AD=√3。C 由题设 BC=1 定在 (√3,1,0)
const D_T = Math.sqrt(3);

const EDGE = 0x3a4460;
const PLANE = 0x4f7cff;
const TARGET = 0x3ddc84;
const IN_PLANE = 0xffb84d;
const ROOF = 0xb07a4a;
const ROOF_HI = 0x4f7cff;
const WALL = 0xd8dee8;
const AXIS = { x: 0xff2d2d, y: 0x1faa4a, z: 0x2f6bff };

const root = document.getElementById('view');
const canvas = document.getElementById('canvas');
document.getElementById('viewFallback').remove();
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
controls.enableRotate = true;
controls.enableZoom = true;
controls.enablePan = true;

scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa8bd, 2.0));
const light = new THREE.DirectionalLight(0xffffff, 2.1);
light.position.copy(toThree([4, 6, 8]));
scene.add(light);

const A = [0, 0, 0];
const B = [Math.sqrt(3), 0, 0];
// 题设 C=(√3,1,0)；第（1）问示意图要矩形且 AD=√3，故图上 C 取 (√3,√3,0)
const C_SOLVE = [Math.sqrt(3), 1, 0];
const P = [0, 0, 2];
let C = C_SOLVE;
let D = [0, D_T, 0];

const group = new THREE.Group();
const pointGroup = new THREE.Group();
const vectorGroup = new THREE.Group();
const planeGroup = new THREE.Group();
const roofGroup = new THREE.Group();
roofGroup.visible = false;
scene.add(group, pointGroup, vectorGroup, planeGroup, roofGroup);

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
    const obj = new THREE.Line(geo, new THREE.LineBasicMaterial({ color }));
    parent.add(obj);
}
function polygon(parent, pts, opacity, color = PLANE) {
    const p = pts.map(toThree);
    const verts = [];
    for (let i = 1; i < p.length - 1; i++) verts.push(...p[0].toArray(), ...p[i].toArray(), ...p[i + 1].toArray());
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false
    }));
    parent.add(mesh);
}
function dot(parent, p) {
    const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 20, 14),
        new THREE.MeshStandardMaterial({ color: 0x172033, roughness: 0.45 })
    );
    mesh.position.copy(toThree(p));
    parent.add(mesh);
}
function spriteText(text, color, worldH = 0.22) {
    const board = document.createElement('canvas');
    const ctx = board.getContext('2d');
    const font = '700 96px "Cambria Math", "Times New Roman", "Microsoft YaHei", serif';
    ctx.font = font;
    const width = Math.ceil(ctx.measureText(text).width + 36);
    const height = 128;
    board.width = width;
    board.height = height;
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, width / 2, height / 2 + 6);
    const map = new THREE.CanvasTexture(board);
    map.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false }));
    sprite.scale.set(worldH * (width / height), worldH, 1);
    return sprite;
}
function addLabel(text, math, color, parent = pointGroup, worldH = 0.22) {
    const sprite = spriteText(text, color, worldH);
    sprite.position.copy(toThree(math));
    parent.add(sprite);
}
function arrow(parent, start, end, color, name, at) {
    const s = toThree(start);
    const e = toThree(end);
    const dir = e.clone().sub(s);
    const len = dir.length();
    const helper = new THREE.ArrowHelper(dir.normalize(), s, len, color, 0.16, 0.09);
    parent.add(helper);
    if (name) addLabel(name, at, '#152238', parent);
}
function axisRay(from, to, color) {
    const a = toThree(from);
    const b = toThree(to);
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-6) return;
    scene.add(new THREE.ArrowHelper(dir.normalize(), a, len, color, 0.18, 0.09));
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

function build(mode) {
    empty(group);
    empty(pointGroup);
    empty(vectorGroup);
    empty(planeGroup);
    // A 原点；AB 沿 +x；AD 沿 +y；AP 沿 +z
    // C 一律用题设 (√3,1,0)，BC=1；第（1）问 D 在正 y 轴，图上取 AD=√3
    C = C_SOLVE.slice();
    D = mode === 2 ? [Math.sqrt(3) / 2, 1.5, 0] : [0, D_T, 0];
    polygon(group, [A, B, C, D], 0.08);
    polygon(group, [P, A, B], 0.08);
    polygon(group, [P, B, C], 0.08);
    polygon(group, [P, C, D], 0.08);
    polygon(group, [P, D, A], 0.08);
    // 与教材图一致：看得见的棱实线，挡在后面的 AD、DC、AC 虚线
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
        addLabel(name, at, '#152238', pointGroup, 0.22);
    });
    dot(pointGroup, D);
    addLabel('D', mode === 2 ? [0.2, 1.62, 0.1] : [-0.18, D_T + 0.16, 0.08], '#152238', pointGroup, 0.22);
    addLabel('AB=√3', mid(A, B, [0, -0.22, 0.04]), '#475569', pointGroup, 0.18);
    addLabel('BC=1', mid(B, C, [0.32, 0, 0.08]), '#475569', pointGroup, 0.18);
    addLabel('PA=2', mid(P, A, [-0.28, 0.06, 0]), '#475569', pointGroup, 0.18);
    addLabel('AC=2', mid(A, C, [0, 0, 0.18]), '#475569', pointGroup, 0.18);
    const note = document.getElementById('viewNote');
    if (mode === 2) {
        rightAngle(group, D, sub(A, D), sub(C, D), 0.16);
        addLabel('AD=√3', mid(A, D, [-0.28, 0.04, 0.1]), '#475569', pointGroup, 0.18);
        addLabel('DC=1', mid(D, C, [0, 0.28, 0.08]), '#475569', pointGroup, 0.18);
        polygon(planeGroup, [A, C, P], 0.2);
        polygon(planeGroup, [C, D, P], 0.28);
        arrow(vectorGroup, A, D, TARGET, '', null);
        arrow(vectorGroup, D, C, IN_PLANE, '', null);
        note.textContent = '第（2）问：A 原点，AB 是 x 轴，AD 是 y 轴，AP 是 z 轴。D 在算出的位置。';
        document.getElementById('plane').textContent = '二面角';
    } else {
        addLabel('AD=√3', mid(A, D, [-0.28, 0.04, 0.08]), '#475569', pointGroup, 0.18);
        polygon(planeGroup, [P, B, C], 0.2);
        arrow(vectorGroup, A, D, TARGET, '', null);
        arrow(vectorGroup, P, B, TARGET, '', null);
        arrow(vectorGroup, B, C, IN_PLANE, '', null);
        note.textContent = 'A 为原点：AB 是 x 轴，AD 是 y 轴，AP 是 z 轴。第（1）问 D 在正 y 轴上；图上取 AD=√3。C=(√3,1,0)，BC=1。';
        document.getElementById('plane').textContent = '平面 PBC';
    }
    applyVis();
}

// 题目图 = 房顶的 1/4：A 是整座房顶底面中心，P 在正上方；完整房顶 = 四个象限拼起来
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
    // 四面坡
    [
        [peak, NE, NW],
        [peak, NW, SW],
        [peak, SW, SE],
        [peak, SE, NE]
    ].forEach((face) => polygon(roofGroup, face, 0.42, ROOF));
    // 题目这一块（第一象限）：加亮，看出是 1/4
    polygon(roofGroup, [peak, A, E], 0.34, ROOF_HI);
    polygon(roofGroup, [peak, E, NE], 0.34, ROOF_HI);
    polygon(roofGroup, [peak, NE, N], 0.34, ROOF_HI);
    polygon(roofGroup, [peak, N, A], 0.34, ROOF_HI);
    line(roofGroup, A, E, 0x2457c5);
    line(roofGroup, E, NE, 0x2457c5);
    line(roofGroup, NE, N, 0x2457c5);
    line(roofGroup, N, A, 0x2457c5);
    // 屋脊线（到四角与四边中点）
    [NE, NW, SW, SE, N, E, S, W].forEach((q) => line(roofGroup, peak, q, EDGE));
    line(roofGroup, NE, NW, EDGE);
    line(roofGroup, NW, SW, EDGE);
    line(roofGroup, SW, SE, EDGE);
    line(roofGroup, SE, NE, EDGE);
    // 墙身：底面矩形往下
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
    // 标出中心与题目 1/4
    dot(roofGroup, A);
    dot(roofGroup, peak);
    addLabel('A', [-0.22, -0.18, 0.08], '#152238', roofGroup, 0.22);
    addLabel('P', [-0.2, 0.06, 2.2], '#152238', roofGroup, 0.22);
    addLabel('题目的 1/4', [bx * 0.55, by * 0.55, 0.9], '#2457c5', roofGroup, 0.2);
    addLabel('完整房顶', [0.15, -by - 0.35, 1.1], '#6b4a2e', roofGroup, 0.22);
}

function setRoofMode(on) {
    showRoof = on;
    document.getElementById('roof').classList.toggle('active', on);
    roofGroup.visible = on;
    group.visible = !on && showBase;
    pointGroup.visible = !on;
    vectorGroup.visible = !on && showVectors;
    planeGroup.visible = !on && showPlane;
    if (on) {
        buildRoof();
        setView('real');
        persp.position.copy(toThree([3.6, -6.2, 3.8]));
        controls.target.copy(toThree([0.2, 0.1, 0.4]));
        controls.update();
        document.getElementById('viewNote').textContent =
            '完整房顶：A 是底面中心，P 在正上方。蓝色高亮是题目里的那 1/4；可旋转查看。';
    } else {
        build(currentMode);
        frame();
    }
}

// 坐标轴：A 原点；AB=+x；AD=+y（画到网格边缘）；AP=+z；正负半轴都画
const GRID_SIZE = 8;
const HALF = GRID_SIZE / 2;
function axisLine(from, to, color) {
    const geo = new THREE.BufferGeometry().setFromPoints([toThree(from), toThree(to)]);
    scene.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color })));
}
axisRay([0, 0, 0], [HALF, 0, 0], AXIS.x);
axisLine([-HALF, 0, 0], [0, 0, 0], AXIS.x);
addLabel('x', [HALF + 0.3, -0.25, 0.05], '#' + AXIS.x.toString(16).padStart(6, '0'), scene, 0.28);
axisRay([0, 0, 0], [0, HALF, 0], AXIS.y);
axisLine([0, -HALF, 0], [0, 0, 0], AXIS.y);
addLabel('y', [0.25, HALF + 0.3, 0.08], '#' + AXIS.y.toString(16).padStart(6, '0'), scene, 0.28);
axisRay([0, 0, 0], [0, 0, 2.9], AXIS.z);
addLabel('z', [0.22, -0.18, 3.1], '#' + AXIS.z.toString(16).padStart(6, '0'), scene, 0.28);

const grid = new THREE.GridHelper(GRID_SIZE, 8, 0xb7c3d4, 0xd9e2ee);
grid.position.y = -0.02;
scene.add(grid);

function applyCabinet(camera) {
    camera.updateProjectionMatrix();
    const e = camera.projectionMatrix.elements;
    // toThree 用 −y：数学 +y → Three −Z。镜头仍在 +z，看向原点。
    // 负剪切 + 原点补偿，使正 y 画到画面右上 45°、半实长。
    const k = -CABINET_K;
    const dist = camera.position.z;
    e[8] = e[0] * k;
    e[9] = e[5] * k;
    e[12] += e[0] * k * dist;
    e[13] += e[5] * k * dist;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
function measureCabinet() {
    oblique.updateMatrixWorld(true);
    const project = (math) => toThree(math).clone().project(oblique);
    const A = project([0, 0, 0]);
    const B = project([1, 0, 0]);
    const Y = project([0, 1, 0]);
    const Z = project([0, 0, 1]);
    const sx = (oblique.right - oblique.left) / 2;
    const sy = (oblique.top - oblique.bottom) / 2;
    const screen = (from, to) => [(to.x - from.x) * sx, (to.y - from.y) * sy];
    const ab = screen(A, B);
    const ay = screen(A, Y);
    const az = screen(A, Z);
    const angle = Math.atan2(ay[1], ay[0]) * 180 / Math.PI;
    const ok = ab[0] > 0 && Math.abs(ab[1]) < 1e-3
        && az[1] > 0 && Math.abs(az[0]) < 1e-3
        && Math.abs(angle - 45) < 0.5
        && ay[0] > 0 && ay[1] > 0;
    return { ok, angle, ab, ay, az };
}
function frameOblique(w, h) {
    const aspect = Math.max(w, 1) / Math.max(h, 1);
    const needX = 6.6;
    const needY = 6.4;
    const viewW = aspect >= needX / needY ? needY * aspect : needX;
    const viewH = viewW / aspect;
    const cx = 1.35;
    const cy = 1.5;
    oblique.left = cx - viewW / 2;
    oblique.right = cx + viewW / 2;
    oblique.top = cy + viewH / 2;
    oblique.bottom = cy - viewH / 2;
    applyCabinet(oblique);
}

// 真实 3D：从 −y 抬高看，+x 右、+y 纵深、+z 上；底面象限逆时针 ⅠⅡⅢⅣ
const frames = {
    1: { eye: [1.2, -5.8, 4.5], at: [0.85, 0.55, 0.6] },
    2: { eye: [1.4, -5.6, 4.3], at: [0.95, 0.7, 0.6] }
};
function frame() {
    const shot = frames[currentMode];
    persp.up.set(0, 1, 0);
    persp.position.copy(toThree(shot.eye));
    controls.target.copy(toThree(shot.at));
    controls.update();
}
function resize() {
    const w = root.clientWidth;
    const h = root.clientHeight;
    persp.aspect = w / Math.max(h, 1);
    persp.updateProjectionMatrix();
    frameOblique(w, h);
    renderer.setSize(w, h, false);
}
window.addEventListener('resize', resize);
resize();

let showBase = true, showVectors = true, showPlane = true, showLabels = true;
let showRoof = false;
let currentMode = 1;
let viewMode = 'real';
function applyVis() {
    if (showRoof) {
        roofGroup.visible = true;
        group.visible = false;
        pointGroup.visible = false;
        vectorGroup.visible = false;
        planeGroup.visible = false;
        return;
    }
    group.visible = showBase;
    pointGroup.visible = true;
    vectorGroup.visible = showVectors;
    planeGroup.visible = showPlane;
    pointGroup.traverse((o) => { if (o.isSprite) o.visible = showLabels; });
}
function setMode(mode) {
    currentMode = mode;
    document.getElementById('q1').classList.toggle('active', mode === 1);
    document.getElementById('q2').classList.toggle('active', mode === 2);
    if (showRoof) setRoofMode(false);
    else {
        build(mode);
        frame();
    }
}
function setView(next) {
    viewMode = next;
    const isReal = next === 'real';
    controls.enabled = isReal;
    controls.enableRotate = isReal;
    controls.enableZoom = isReal;
    controls.enablePan = isReal;
    document.getElementById('real').classList.toggle('active', isReal);
    document.getElementById('paper').classList.toggle('active', next === 'paper');
}
document.getElementById('q1').onclick = () => setMode(1);
document.getElementById('q2').onclick = () => setMode(2);
document.getElementById('real').onclick = () => setView('real');
document.getElementById('paper').onclick = () => setView('paper');
document.getElementById('roof').onclick = () => setRoofMode(!showRoof);
document.getElementById('all').onclick = () => {
    if (showRoof) setRoofMode(false);
    showBase = true;
    showVectors = true;
    showPlane = true;
    applyVis();
    sync();
};
document.getElementById('base').onclick = () => {
    if (showRoof) setRoofMode(false);
    showBase = !showBase;
    group.visible = showBase;
    sync();
};
document.getElementById('vectors').onclick = () => {
    if (showRoof) setRoofMode(false);
    showVectors = !showVectors;
    vectorGroup.visible = showVectors;
    sync();
};
document.getElementById('plane').onclick = () => {
    if (showRoof) setRoofMode(false);
    showPlane = !showPlane;
    planeGroup.visible = showPlane;
    sync();
};
document.getElementById('labels').onclick = () => {
    showLabels = !showLabels;
    applyVis();
    document.getElementById('labels').textContent = showLabels ? '隐藏标注' : '显示标注';
};
document.getElementById('reset').onclick = () => {
    if (showRoof) {
        persp.position.copy(toThree([3.6, -6.2, 3.8]));
        controls.target.copy(toThree([0.2, 0.1, 0.4]));
        controls.update();
    } else frame();
};
function sync() {
    if (!showRoof) {
        group.visible = showBase;
        vectorGroup.visible = showVectors;
        planeGroup.visible = showPlane;
    }
    ['all', 'base', 'vectors', 'plane'].forEach((id) => document.getElementById(id).classList.remove('active'));
    document.getElementById('all').classList.add('active');
}
setMode(1);
resize();
const cabinetCheck = measureCabinet();
window.__cabinetCheck = cabinetCheck;
if (!cabinetCheck.ok) {
    console.warn('斜二测校验未通过', cabinetCheck);
}
// 默认真实 3D（可旋转/缩放/平移）；高考斜二测可切换，与教材图同向：x 右、z 上、y 右上
setView('real');

function activeCamera() {
    return viewMode === 'real' ? persp : oblique;
}
function snapshotForPrint() {
    renderer.render(scene, activeCamera());
    document.getElementById('viewShot').src = canvas.toDataURL('image/png');
}
window.addEventListener('beforeprint', snapshotForPrint);
function animate() {
    requestAnimationFrame(animate);
    if (viewMode === 'real') controls.update();
    renderer.render(scene, activeCamera());
}
animate();
