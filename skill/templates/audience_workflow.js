// audience_workflow.js — 观众回放的盲看 + 对账（交给 DSH workflow 工具跑；args 见下）。
// 先在项目里跑：audience.py beats <beats.json> --timeline …（信息表本身过关）
//              audience.py pack <film.mp4> --timeline … -o study/audience_vNN（出盲看包 + study/audience_vNN.map.json）
// args = {proj, pack, map, beats, out, viewers: 3}
//   盲看的人：只许读 pack 目录里的图，不许读项目里任何别的文件（剧本、剪辑表、信息表、日志都会让他「知道」）。
//   对账的人：拿观众原话 + 信息表 + 镜号映射，逐条判 got/wrong/miss，写 <out>/recon_vK.json，最后由 audience.py score 汇总。
phase("盲看");
const n = args.viewers || 3;
const viewerPrompt = (k) => `你是第一次看这条动画短片的普通观众（第 ${k} 号）。片子没有对白，你也听不到声音。
只许读这个目录里的东西：${args.pack}（index.md 和 001.jpg… 按顺序）。不许打开、搜索、列出这个目录以外的任何文件或目录；不知道片子讲什么，也别去找。
每张图是一镜里你来得及看清的样子：标了「第几镜 · 几秒」，短镜头只有一两张；四周虚化的地方你没看清，只有清楚的那一处是你在盯的。
按顺序一镜一镜看，每镜写一行：「第N镜：我看到… / 我以为在发生… / 我在等…」，看不懂、愣住、跟上一镜接不上就写「愣住：为什么」。别猜创作意图，只写一个普通观众此刻的真实理解。
全部看完，用三句话复述这个故事（谁、想干什么、发生了什么、结局），再写你最没看懂的两处。
把这些写进 ${args.out}/viewer_${k}.md（只建这一个文件）。回复里贴三句话复述。`;
const views = await parallel(Array.from({length: n}, (_, i) => () => agent(viewerPrompt(i + 1), {label: `观众${i + 1}`, phase: "盲看"})));
phase("对账");
const reconPrompt = (k) => `你是对账员。读：观众笔记 ${args.out}/viewer_${k}.md；信息表 ${args.beats}（观众必须读到的事）；镜号↔镜头 id 映射 ${args.map}。
对信息表每一条判：got（观众笔记里明确读到了这件事的意思，措辞不同没关系）/ wrong（读成了别的意思）/ miss（没提到）。从严：模糊沾边算 miss。
stuck：观众写了「愣住」或明显接不上的镜头，换成镜头 id（用映射）。early：观众在信息表交代那条之前就已经猜到的条目 id。
写 ${args.out}/recon_v${k}.json，格式 {"viewer":"v${k}","beats":{"B1":"got",…},"stuck":["r1",…],"early":[],"notes":{"B3":"为什么判 miss/wrong，引观众原话"}}。只建这一个文件。回复一行：got/wrong/miss 各几条。`;
const recons = await parallel(Array.from({length: n}, (_, i) => () => agent(reconPrompt(i + 1), {label: `对账${i + 1}`, phase: "对账"})));
return {views, recons};
