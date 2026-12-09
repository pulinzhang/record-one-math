(function () {
    var html = ''
        + '<div class="canvas-wrap">'
        + '<svg viewBox="0 0 720 420" role="img" aria-label="示意图。蓝灰虚线是海拔 B。绿路是存在的一条，最高点不超过 B。橙路是任意的一条：右边最高点等于 B，中间最高点大于 B。">'
        + '<rect width="720" height="420" fill="#f7fafc"/>'
        + '<circle cx="78" cy="54" r="22" fill="#f6c445"/>'
        + '<g stroke="#f6c445" stroke-width="3" stroke-linecap="round">'
        + '<line x1="78" y1="22" x2="78" y2="12"/>'
        + '<line x1="78" y1="86" x2="78" y2="96"/>'
        + '<line x1="46" y1="54" x2="36" y2="54"/>'
        + '<line x1="110" y1="54" x2="120" y2="54"/>'
        + '<line x1="55" y1="31" x2="48" y2="24"/>'
        + '<line x1="101" y1="77" x2="108" y2="84"/>'
        + '<line x1="101" y1="31" x2="108" y2="24"/>'
        + '<line x1="55" y1="77" x2="48" y2="84"/>'
        + '</g>'
        + '<ellipse cx="168" cy="58" rx="28" ry="16" fill="#fff"/>'
        + '<ellipse cx="190" cy="64" rx="22" ry="14" fill="#fff"/>'
        + '<ellipse cx="148" cy="66" rx="18" ry="12" fill="#fff"/>'
        + '<path d="M210 332 C 280 332, 300 78, 360 78 C 420 78, 430 332, 510 332 Z" fill="#fde7c7" stroke="#c2410c" stroke-width="4" stroke-linejoin="round"/>'
        + '<path d="M430 332 C 490 332, 510 168, 575 168 C 640 168, 650 332, 700 332 Z" fill="#ffe8cc" stroke="#c2410c" stroke-width="4" stroke-linejoin="round"/>'
        + '<path d="M28 332 C 80 332, 100 168, 155 168 C 210 168, 220 332, 286 332 Z" fill="#d9f3e4" stroke="#166534" stroke-width="4" stroke-linejoin="round"/>'
        + '<line x1="24" y1="168" x2="696" y2="168" stroke="#475569" stroke-width="3" stroke-dasharray="8 7"/>'
        + '<text x="688" y="156" text-anchor="end" fill="#475569" font-size="28" font-weight="700" font-family="Microsoft YaHei, PingFang SC, sans-serif">B</text>'
        + '<circle cx="155" cy="168" r="7" fill="#166534"/>'
        + '<circle cx="360" cy="78" r="7" fill="#c2410c"/>'
        + '<circle cx="575" cy="168" r="7" fill="#c2410c"/>'
        + '<rect x="24" y="332" width="672" height="8" fill="#86efac"/>'
        + '<text x="155" y="210" text-anchor="middle" fill="#166534" font-size="22" font-weight="700" font-family="Microsoft YaHei, PingFang SC, sans-serif">最高点 ≤ B</text>'
        + '<text x="360" y="64" text-anchor="middle" fill="#c2410c" font-size="22" font-weight="700" font-family="Microsoft YaHei, PingFang SC, sans-serif">最高点 &gt; B</text>'
        + '<text x="575" y="148" text-anchor="middle" fill="#c2410c" font-size="22" font-weight="700" font-family="Microsoft YaHei, PingFang SC, sans-serif">最高点 = B</text>'
        + '<text x="155" y="378" text-anchor="middle" fill="#166534" font-size="24" font-weight="700" font-family="Microsoft YaHei, PingFang SC, sans-serif">存在：这一条交差</text>'
        + '<text x="500" y="378" text-anchor="middle" fill="#c2410c" font-size="24" font-weight="700" font-family="Microsoft YaHei, PingFang SC, sans-serif">任意：每条都低不下去</text>'
        + '</svg>'
        + '<p class="cap">绿路是存在的一条，拿出来交差。橙路是任意的一条：山尖蹭一下 \\(B\\)，或者半路冲过 \\(B\\)，都是路过顶了一下。这一下就让这条路没法全程压在 \\(B\\) 下面。</p>'
        + '</div>';

    function mount() {
        var nodes = [].slice.call(document.querySelectorAll("[data-roads]"));
        if (!nodes.length) return [];
        var placed = [];
        nodes.forEach(function (node) {
            var holder = document.createElement("div");
            holder.innerHTML = html;
            var figure = holder.firstElementChild;
            node.replaceWith(figure);
            placed.push(figure);
        });
        return placed;
    }

    function typeset(nodes) {
        var mj = window.MathJax;
        if (!nodes.length || !mj || !mj.typesetPromise) return;
        mj.typesetPromise(nodes).catch(function () {});
    }

    function whenMath(done) {
        var tries = 0;
        (function tick() {
            var mj = window.MathJax;
            if (mj && mj.startup && mj.startup.promise) {
                mj.startup.promise.then(done, done);
                return;
            }
            if (tries++ > 80) {
                done();
                return;
            }
            setTimeout(tick, 100);
        })();
    }

    window.RoadsFigure = {
        html: function () {
            return html;
        }
    };

    function start() {
        whenMath(function () {
            typeset(mount());
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start);
    } else {
        start();
    }
})();
