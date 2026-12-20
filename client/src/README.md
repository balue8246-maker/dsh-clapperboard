# client/src

`client.js`（宿主加载的那一个文件）由这里的 `.js` 按文件名顺序首尾相接拼成：`node dev/build-client.mjs`。
只改这里，改完重拼；`node --test test/` 里有一条查 `client.js` 是不是最新的。

- 所有部分在同一个作用域里（加载器的 `factory`）：后面的文件能用前面文件声明的任何东西，不写 import / export。
- 一个功能一个文件，文件名前的数字定先后。新功能加新文件（例如 `45-wall.js`），不往别人的文件里塞大段代码；必须改别人的文件时只加接入的那一两行。
- 样式：新功能把自己的规则 `STYLES.push(\`…\`)`，不改 `80-css.js`（那是骨架的）。类名用 `cb-<功能>-` 开头。
- 界面上的字都走 `t('…')`，英文加在 `00-head.js` 的 `en` 表里（这一处大家都会改，只加自己的键，一行一组）。
- 不 `require` 宿主的包（`react` 除外）；不往 `document.body` 挂东西；不用 iframe。
