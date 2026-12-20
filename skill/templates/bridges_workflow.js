// bridges_workflow.js — 切点盲看（交给 DSH workflow 工具跑；args 见下）。
// 先在项目里跑：bridges.py pack <film.mp4> --timeline … -o study/bridges_vNN（出包 + study/bridges_vNN.map.json + 包号）
// 包出完再起本 workflow：盲看进行中别再跑 pack（会换包；score 会按刀数/包号拒收旧答案）。
// args = {pack, out_prefix, viewers: 3}
//   pack       = study/bridges_vNN 的绝对路径
//   out_prefix = 答案前缀的绝对路径，例 …/study/bridges_vNN_r1 → 写 …_r1_answer_v1.json …
// 跑完：bridges.py score study/bridges_vNN.map.json <out_prefix>_answer_v*.json
// 将 missing 提炼为具体修订要点，不直接转发观众笔记。
phase("盲看");
const n = args.viewers || 3;
const ask = (k) => `你是第一次看这部短片的普通观众（盲看，第 ${k} 号）。先读 ${args.pack}/ASK.md 并严格照它做：按顺序看 ${args.pack}/ 里的 cut_NNN.jpg（每张左边是切之前最后一帧，右边是切之后第一帧）。
不许打开、搜索、列出 ${args.pack}/ 以外的任何文件（尤其是 .map.json、剧本、代码、别人的答案）。
看完把答案写到 ${args.out_prefix}_answer_v${k}.json，格式严格照 ASK.md（含 "viewer":"v${k}" 和 ASK.md 末尾给的 "pack"），每一刀都要有，键是去掉前导零的刀号字符串。
ok=false 只用于「这一刀前后接不上、看不懂为什么到了这里」。只建这一个文件。写完只回一行：写了多少刀、哪几刀 false。`;
return await parallel(Array.from({length: n}, (_, i) => () => agent(ask(i + 1), {label: `观众${i + 1}`, phase: "盲看"})));
