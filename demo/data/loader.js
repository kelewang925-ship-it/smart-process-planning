/**
 * 演示数据加载器
 * 数据文件位于 demo/data/*.json，按业务表拆分；页面只做读取与本地交互。
 * 后端实现时可按同名资源提供 GET /api/v1/<name>。
 */
(function () {
  const BASE = new URL('.', document.currentScript.src);
  const cache = new Map();

  const camel = (name) => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

  window.loadData = async function loadData(names) {
    const out = {};
    await Promise.all(
      names.map(async (name) => {
        if (!cache.has(name)) {
          const url = new URL(name + '.json', BASE).href;
          const res = await fetch(url, { cache: 'no-store' });
          if (!res.ok) throw new Error(name + '.json · HTTP ' + res.status);
          cache.set(name, await res.json());
        }
        out[camel(name)] = cache.get(name);
      })
    );
    return out;
  };

  window.showLoadError = function showLoadError(err) {
    const main = document.querySelector('.main');
    if (!main) return;
    const box = document.createElement('div');
    box.className = 'notice r';
    box.style.margin = '0 0 16px';
    box.innerHTML =
      '<b>演示数据未能加载</b>' +
      '浏览器在 file:// 下禁止读取本地 JSON（' + String(err && err.message ? err.message : err) + '）。' +
      '请在 <code>demo/pages/</code> 目录双击「本地预览.cmd」，或在本项目根目录执行 ' +
      '<code>python -m http.server 8123</code>，再访问 ' +
      '<code>http://localhost:8123/demo/pages/index.html</code>。';
    main.prepend(box);
  };
})();
