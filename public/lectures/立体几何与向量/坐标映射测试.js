import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 数学 [x, y, z]（x 右，y 后，z 上）→ Three.js（y 朝上）。取 −y 保持右手系，象限逆时针。
const toThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
// 斜二测：y 轴右上 45°，沿 y 的长度是实长的一半。单位深度的屏幕分量是 (1/2)cos45°。
const CABINET_K = Math.SQRT2 / 4;

const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const note = document.getElementById('note');
document.getElementById('fallback').remove();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf4f7fb);

const persp = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
persp.up.set(0, 1, 0);
// 几乎正对 xz：画面 x 向右、y 向后方、z 向上
persp.position.copy(toThree([-1.2, -7.8, 2.9]));

const oblique = new THREE.OrthographicCamera(-4, 4, 3, -3, 0.1, 50);
oblique.up.set(0, 1, 0);
oblique.position.set(0, 0, 16);
oblique.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const controls = new OrbitControls(persp, canvas);
controls.enableDamping = true;
controls.enableRotate = true;
controls.enableZoom = true;
controls.enablePan = true;
controls.target.copy(toThree([0.35, 0.55, 0.6]));

const grid = new THREE.GridHelper(8, 8, 0xb7c3d4, 0xd9e2ee);
grid.position.y = -0.02;
scene.add(grid);

const points = [
    { name: 'A', at: [0, 0, 0], label: [-0.34, -0.28, 0.02] },
    { name: 'B', at: [1, 0, 0], label: [1.28, -0.22, 0.08] },
    { name: 'D', at: [0, 2, 0], label: [0.22, 2.28, 0.1] },
    { name: 'P', at: [0, 0, 2], label: [0.24, -0.22, 2.28] }
];
const axes = [
    { name: 'x', dir: [1, 0, 0], color: 0xff2d2d, label: [3.15, -0.14, 0.04] },
    { name: 'y', dir: [0, 1, 0], color: 0x1faa4a, label: [0.18, 3.15, 0.08] },
    { name: 'z', dir: [0, 0, 1], color: 0x2f6bff, label: [0.18, -0.1, 3.15] }
];

function spriteText(text, color) {
    const board = document.createElement('canvas');
    board.width = 256;
    board.height = 256;
    const ctx = board.getContext('2d');
    ctx.clearRect(0, 0, 256, 256);
    ctx.fillStyle = color;
    ctx.font = '700 144px "Cambria Math", "Times New Roman", "Microsoft YaHei", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 138);
    const map = new THREE.CanvasTexture(board);
    map.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false }));
    sprite.scale.set(0.46, 0.46, 1);
    return sprite;
}
function addLabel(text, math, color) {
    const sprite = spriteText(text, color);
    sprite.position.copy(toThree(math));
    scene.add(sprite);
}
function cssColor(hex) {
    return '#' + hex.toString(16).padStart(6, '0');
}

points.forEach(({ name, at, label }) => {
    const ball = new THREE.Mesh(
        new THREE.SphereGeometry(0.07, 24, 16),
        new THREE.MeshBasicMaterial({ color: 0x1b2433 })
    );
    ball.position.copy(toThree(at));
    scene.add(ball);
    addLabel(name, label, '#152238');
});
axes.forEach(({ name, dir, color, label }) => {
    const arrow = new THREE.ArrowHelper(toThree(dir).normalize(), toThree([0, 0, 0]), 2.8, color, 0.18, 0.09);
    scene.add(arrow);
    addLabel(name, label, cssColor(color));
});

// 正对数学 xz 平面后，把深度剪切到右上 45°。
// toThree 用 −y：数学 +y → Three −Z。镜头在 +z；负剪切 + 原点补偿，正 y 到右上。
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
function frameOblique(w, h) {
    const aspect = Math.max(w, 1) / Math.max(h, 1);
    const needX = 7.2;
    const needY = 7.2;
    const viewW = aspect >= needX / needY ? needY * aspect : needX;
    const viewH = viewW / aspect;
    const cx = 1.15;
    const cy = 1.2;
    oblique.left = cx - viewW / 2;
    oblique.right = cx + viewW / 2;
    oblique.top = cy + viewH / 2;
    oblique.bottom = cy - viewH / 2;
    applyCabinet(oblique);
}
function measureCabinet() {
    oblique.updateMatrixWorld(true);
    const rotation = oblique.matrixWorld.elements;
    const aligned = [0, 1, 2, 4, 5, 6, 8, 9, 10].every((index, n) => {
        const expect = n % 4 === 0 ? 1 : 0;
        return Math.abs(rotation[index] - expect) < 1e-5;
    });
    const project = (math) => toThree(math).project(oblique);
    const A = project([0, 0, 0]);
    const B = project([1, 0, 0]);
    const D = project([0, 2, 0]);
    const P = project([0, 0, 2]);
    const sx = (oblique.right - oblique.left) / 2;
    const sy = (oblique.top - oblique.bottom) / 2;
    const screen = (from, to) => [(to.x - from.x) * sx, (to.y - from.y) * sy];
    const ab = screen(A, B);
    const ad = screen(A, D);
    const ap = screen(A, P);
    const len = (v) => Math.hypot(v[0], v[1]);
    const angle = Math.atan2(ad[1], ad[0]) * 180 / Math.PI;
    const ok = aligned
        && Math.abs(ab[1]) < 1e-3 && ab[0] > 0
        && Math.abs(ap[0]) < 1e-3 && ap[1] > 0
        && Math.abs(angle - 45) < 0.2
        && Math.abs(len(ad) / len(ab) - 1) < 0.02
        && Math.abs(len(ap) / len(ab) - 2) < 0.02;
    return { ok, aligned, angle, ab, ad, ap };
}

let mode = 'real';
const captions = {
    real: '真实 3D：左键旋转，滚轮缩放，右键平移。A(0, 0, 0)，B(1, 0, 0)，D(0, 2, 0)，P(0, 0, 2)。x 红、y 绿、z 蓝。',
    paper: '高考斜二测铁律：右=正 x，上=正 z，右上 45°=正 y。箭头指右上；D 在右上就是正 y 延伸。沿 y 半实长。角度已锁死。'
};
function setMode(next) {
    mode = next;
    const isReal = next === 'real';
    controls.enabled = isReal;
    controls.enableRotate = isReal;
    controls.enableZoom = isReal;
    controls.enablePan = isReal;
    document.getElementById('real').classList.toggle('active', isReal);
    document.getElementById('paper').classList.toggle('active', next === 'paper');
    note.textContent = captions[next];
}
document.getElementById('real').onclick = () => setMode('real');
document.getElementById('paper').onclick = () => setMode('paper');

function resize() {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    persp.aspect = w / Math.max(h, 1);
    persp.updateProjectionMatrix();
    frameOblique(w, h);
    renderer.setSize(w, h, false);
}
window.addEventListener('resize', resize);
resize();
const cabinet = measureCabinet();
console.assert(cabinet.ok, cabinet);
if (!cabinet.ok) note.textContent = `斜二测校验未通过：正 y 方位角 ${cabinet.angle.toFixed(1)}°（应为 45°）。`;
else setMode('paper');
window.__cabinetCheck = cabinet;

function animate() {
    requestAnimationFrame(animate);
    if (mode === 'real') controls.update();
    renderer.render(scene, mode === 'real' ? persp : oblique);
}
animate();
