// Clapperboard · film library and frame review
window.__ModuleLoader__.load({
  id: 'dsh-clapperboard',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState, useLayoutEffect, Fragment } = React

    const NS = 'clapperboard.panel'
    const PANEL_ID = 'clapperboard'
    const INK = '#FF4F3A'
    const INK_W = 6
    // A part that brings its own look pushes its rules here; the page's one <style> carries CSS and these.
    const STYLES = []
    const pad = (n, w) => String(n).padStart(w || 2, '0')
    function pathOf(stroke) {
      if (!stroke.length) return ''
      let d = 'M' + stroke[0][0].toFixed(1) + ' ' + stroke[0][1].toFixed(1)
      for (let i = 1; i < stroke.length; i++) d += 'L' + stroke[i][0].toFixed(1) + ' ' + stroke[i][1].toFixed(1)
      return d
    }

    // ------------------------------------------------------------------ icons
    function PlayIcon({ playing }) {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true },
        playing ? h(Fragment, null, h('rect', { x: 3.5, y: 2.5, width: 3, height: 11, rx: 1, fill: 'currentColor' }), h('rect', { x: 9.5, y: 2.5, width: 3, height: 11, rx: 1, fill: 'currentColor' }))
          : h('path', { d: 'M4.5 2.8v10.4c0 .6.6.9 1.1.6l8-5.2a.7.7 0 0 0 0-1.2l-8-5.2c-.5-.3-1.1 0-1.1.6Z', fill: 'currentColor' }))
    }

    let t, host
    const en = {
      panel:'Clapperboard','片库':'Films','新片':'New film','片名':'Title','找片子':'Search films',
      '确定':'Confirm','取消':'Cancel','改名':'Rename','恢复':'Restore',
      '工具没下载成，看看网络，再点一次「换个角度」':'The tool did not download. Check the network, then press “Angle” again.','这一帧没准备好，再点一次「换个角度」':'This frame is not ready. Press “Angle” again.','电脑上少装了一样工具，跟导演说一声，让它装好':'A tool is missing on this computer. Ask the director to install it.',
      '更多':'More','关闭':'Close','今天':'Today','昨天':'Yesterday','没成功':'Failed','重试':'Retry',
      '这部片还没有导演，先选一个或新建一个':'This film has no director yet. Choose or create one.','DSH 还没准备好，等几秒再试':'DSH is not ready yet. Try again in a few seconds.','没能放进导演的输入框，再试一次':'Could not add it to the director\'s message box. Try again.',
      '播放':'Play','暂停':'Pause','后退一点':'Back','前进一点':'Forward','上一镜':'Previous shot','下一镜':'Next shot','声音':'Sound','静音':'Mute',
      '放大':'Enlarge','缩小':'Shrink','进度':'Position','这一版':'Latest','上一版':'Previous','和上一版比':'Compare','留下这句':'Keep this',
      '回片库':'All films',
      '有 {n} 部旧片没搬过来':'{n} older films did not come over','《{f}》的导演':'Directing “{f}”',
      '等你':'Review','可以':'Looks good','还不对':'Needs work','知道了':'Got it',
      '圈一下':'Circle','太暗':'Too dark','太快':'Too fast','字太小':'Too small','挡住了':'In the way',
      '不要这个':'Remove this','被切掉了':'Cropped','太亮':'Too bright','慢一点':'Slower','撤销':'Undo','已删掉':'Deleted','已删掉 {n} 条':'{n} deleted','没删成，已放回输入口':'Could not delete — put back','恢复不了了':'Could not restore','排在导演手头这件事后面':'Queued behind what the director is doing','还有 {n} 条没发':'{n} more not sent','排着':'Queued','这里已经改选了，没恢复':'You chose again here — not restored','恢复了 {n} 条；另有 {m} 条这里已经改选了，没恢复':'{n} restored; {m} not — you chose again there','其余的恢复了；有的已经不在了':'The rest are back; some no longer exist','没恢复成':'Not restored','已恢复，但没放进输入口':'Restored, but not in your message','没删成，也没能放回去':'Could not delete, and could not put it back','放回输入口':'Put back','再试一次':'Try again','已加入':'Added','加入':'Add','加入要发的话':'Add to message','记下了，还没发给导演。想好了按右下角的发送。':'Noted — not sent to the director yet. Press send, bottom right, when you are ready.',
      '板子':'Board','对话':'Chat','找导演':'Choose chat','找会话':'Search chats','新会话':'New session',
      '还没有导演会话':'No director yet','选择已有会话':'Choose existing chat','新建导演会话':'New director chat','连接中…':'Connecting…',
      '没有匹配的会话':'No matching chats','没有可用的会话':'No available chats','改用本地视频':'Use a local video','检查密钥':'Check key',
      '拆参考':'Study a video','粘贴抖音或小红书链接':'Paste a Douyin or Xiaohongshu link','选择本地视频':'Choose video file','换视频':'Change file',
      '链接设置':'Link settings','设置密钥':'Set API key','保存密钥':'Save key','移除密钥':'Remove key','确认移除':'Confirm removal',
      '已保存，输入可更换':'Saved. Type to replace','输入密钥':'Enter key','此入口共用密钥和额度。':'Key and quota are shared here.',
      '开始分析':'Analyze','读取一次':'Read once','分析中…':'Analyzing…','加入待发':'Add to draft','交给导演':'Ask director',
      '挑拍法':'Pick details','想借哪一段的拍法？':'Which parts do you like?',
      '三版选片':'Compare takes','边看边挑，把喜欢的段落拼成一条':'Combine the parts you like from three takes',
      '用过的参考':'Recent references','借用参考':'Reuse reference','只借取样和本机分析，不带原声。':'Use sampled frames and local analysis only, without audio.',
      '还想补充什么？选填':'Anything to add? Optional','清空选择':'Clear picks','取消对照':'Remove comparison',
      '节奏':'Pacing','构图':'Framing','光色':'Lighting','未带原声':'Original audio excluded','{n} 段':'{n} parts','第 {n} 段':'Part {n}',
      '点选你想借的拍法，也可以直接写。':'Pick what to borrow or write a note.','选好导演后，回到「拆参考」继续。':'Choose a director, then return to Study a video.',
      '借拍法 · {n} 段':'Study · {n} parts','从哪里开始？':'Where would you like to start?',
      '挑出喜欢的片段，借它的拍法':'Choose moments from a reference','用自己的照片做一版短片和图文':'Make a short and a set of posts','先和导演聊聊':'Start with a conversation',
      '本机分析 · 免费':'Analyze on host · Free','拆参考试拍':'Study & adapt','选视频，再用自己的图片试拍':'Study a video, then use your own photos','导演生成未配置':'Director generation not set up',
      '换参考':'Change video','试拍':'Try a cut','分析依据':'Analysis details','拍法':'How to shoot','全部取样':'All samples',
      '固定左帧':'Pin left','取消固定':'Unpin','上一帧':'Previous frame','下一帧':'Next frame','用这两帧提问':'Ask about these frames',
      '对比这两帧的构图、光色和节奏':'Compare the framing, lighting and timing','两帧对照':'Compare frames','展开看图':'Inspect frames',
      '修复网络后重新准备':'Prepare after reconnecting','请截取 2 秒到 3 分钟的片段。':'Select 2 seconds to 3 minutes.',
      '旧片可分析。试拍请用新片。':'Start a new film for a trial cut.','试拍将等比缩短至 120 秒。':'Trial cut scaled to 120 seconds.',
      '还缺商品图':'Add a product image','还缺商品名':'Add a product name','第 {n} 镜还缺标题':'Add a title to shot {n}','第 {n} 镜还缺说明':'Add a caption to shot {n}',
      '请缩短标出的文字':'Shorten highlighted text','沿用主图':'Use main photo','无声分镜和图文':'Silent storyboard and pages','保留旧版':'Keep previous cut',
      '仅在制作时上传':'Uploaded on export','换图后重填文案':'Changing the product resets the copy','5 秒无声短片 · 2 页图文':'Silent 5 s video · 2 pages',
      '想借鉴的画面、动作或节奏':'A shot, gesture or rhythm to study','发送后，模型会收到取样和文字，可能计费。':'Sending shares frames and text with the model. Charges may apply.',
      '仅限授权素材。片库只存取样和分析。':'Authorized material only. Only samples and analysis are saved.','新分析会替换上一次。':'Replaces the previous analysis.',
      'TikHub 可能扣费，失败也可能计费。':'TikHub may charge even on failure.','保存中…':'Saving…','清空链接':'Clear link',
      '下载':'Download','定稿':'Approve cut','意见':'Feedback','加入对话':'Add to chat','不要这条':'Discard','选用':'Choose',
      '还没选片':'Select film','导演在做':'In production','前后对比':'Compare','成片不在了':'Video unavailable',
      '上一段':'Previous shots','下一段':'Next shots','看新版':'New cut','改主意':'Change choice','查看':'View',
      '信箱':'Inbox','收起':'Hide','试试':'Try it','不用':'Skip','现在':'Now',
      '导演想这样':'Director’s take','换一种':'Choose again','撤回':'Take back','再试':'Try again',
      '用了':'Used','没采纳':'Not taken','导演':'Director','业余导演工作台':'The amateur director’s desk','跟导演说想拍什么':'Tell the director your idea','先这样做了':'Went ahead','没看过':'New','更早':'Earlier','有新的就亮出来':'Show new ones'
      ,'待发':'Pending'
      ,'没发出去 · 你写的都还在':'Not sent · what you wrote is still there','去发送':'Go to send','已发给导演':'Sent to the director'
      ,'导演没接上，因为 DSH 还没登录模型':'No director yet: DSH is not signed in to a model','还没登录模型':'Not signed in','登录好了，再发一次':'Signed in. Send again','这一轮没做完':'Not finished','去登录':'Sign in'
      ,'你的话还在右边，登录后再发':'Your words are on the right. Sign in, then send again'
      ,'你的话还在右边。到 DSH「设置」的「模型」里填好密钥，再发一次':'Your words are on the right. Add a key under Models in DSH Settings, then send again'
      ,'登录好了，到右边把那句话再发一次':'Signed in. Send your words again on the right'
      ,'导演这一轮没做完，原因在右边':'The director did not finish. The reason is on the right','你的话没丢，也在右边':'Your words are there too'
      ,'这次小样已发或排着，不用再发':'This sample request was sent or queued. No need to send it again.','核对没成功，请稍后再发':'Could not verify delivery. Try again later.'
      ,'刚开始':'just started','已经 {n} 分钟':'{n} min so far','已经 {h} 小时 {n} 分钟':'{h} h {n} min so far','刚才：{say}':'Just now: {say}','第一版可能要等半小时左右':'A first cut can take half an hour or so','去对话里看导演在做什么':'See what the director is doing in the chat'
      ,'导演已经 {n} 分钟没有新动静，可以去对话里看看它在做什么':'Nothing new from the director for {n} min — you can look in the chat to see what it is doing'
      ,'你有 {n} 条还没发给导演':'{n} not sent to the director yet','{n} 件等你回':'{n} waiting','{n} 条没发':'{n} not sent','看看':'Show','新的一版好了 · 第 {n} 版':'A new cut is ready · cut {n}'
      ,'导演回话了：没改成':'The director replied: not changed','导演回话了：有 {n} 条没改成':'The director replied: {n} not changed','导演有 {n} 件事等你回':'The director is waiting on you for {n}','说一句想拍什么，按发送':'Say what you want to film, then press send'
      ,'还没发给导演的':'Not sent yet','这些只是先记下了。按右边输入口的发送，导演才收到。':'These are only noted. The director gets them when you press send in the box on the right.','删掉这条':'Delete this','你写的一段话':'Something you wrote'
      ,'导演没改成':'Not changed','再说一句':'Say more','导演说：':'Director: ','好，知道了':'OK, noted'
      ,'说完按发送，导演做第一版，可能要等半小时左右。做的时候这里会写着做到哪了，做好了片子出现在这里。':'Press send and the director makes a first cut; it can take half an hour or so. While it works, this says how far it has got; the film appears here when it is done.'
      ,'片子':'Films','专注':'Focus','复制':'Duplicate','删除':'Delete','最近删除':'Recently deleted'
      ,'白模':'White model','把画面揭开，下面是白模，人和镜头都能拖':'Pull the picture open: the white model is underneath, and people and camera can be dragged','你摆过这个镜头的白模':'You moved this shot in the white model','{n} 秒':'{n} s','转身':'Turn','白模和成片的分界':'Between the white model and the film','成片':'Film','放一遍':'Play shot','撤一步':'Undo','还原':'Reset','这台电脑画不出白模':'This computer cannot draw the white model','记下了。发给导演以后，只重拍这一镜':'Noted. Once you send it, only this shot is made again','还没存上，先别刷新':'Not saved yet. Do not reload','再存一次':'Save again','另一页刚摆过，这是最新的样子':'Just moved in another page. This is the latest','停在哪一刻，拖的就是哪一刻':'Where the film stands is the moment you change','只放这一镜':'Plays this shot only','回到导演原来摆的样子':'Back to the way the director had it','把画面盖回去':'Cover it with the film again','拖人、拖手、拖东西都行，拖空的地方是转镜头':'Drag a person, a hand or a thing. Drag empty space to move the camera','这一镜还没有白模':'This shot has no white model yet','已经让导演搭了':'The director has been asked','让导演搭一个':'Ask the director for one','搭白模':'White model','白模没打开':'The white model did not open','盖回去':'Close'
      ,'返回':'Back','画风':'Style','色调':'Color','时间':'Time of day','换个角度':'Angle','多来点':'More','少来点':'Less','回看':'Revisit'
      ,'我的':'Mine','我的拼法':'My cut','秒':'s','开头':'Start','结尾':'End','拍法':'Takes'
      ,'要发的拼法已更新':'Cut updated for sending','拼法还没对上，请重新加入再发':'Cut does not match. Add it again before sending.'
      ,'这条在别处改过了':'Changed elsewhere','用新的':'Use new','删掉':'Remove','这条在别处改过了，核对后再发':'Changed elsewhere. Check before sending.'
      ,'故事':'Story','看片':'Watch','留下':'Keep','全撤':'Undo all','加一拍':'Add a beat','停顿':'Beat','认定':'Picked','人物':'Person','东西':'Thing','地方':'Place','感觉':'Look'
      ,'改字':'Edit text'
      ,'看图文':'View pages','下载图文':'Download pages','图文':'Pages','可编辑工程':'Editable project','上一页图文':'Previous page','下一页图文':'Next page','回到这镜改字':'Edit shared text in this shot','这页已锁定':'Page locked','图文没加载出来':'Could not load this page'
      ,'有个好点子捂不住了？':'An idea you can’t hold in?','你想改哪里？':'What would you change?','这个镜头换个角度？':'This shot from another angle?','角度':'angle','这两镜换个顺序？':'Swap these two shots?','说一句，就开拍':'Say the word, and we roll'
      ,'跟导演说':'Talk to the director'
      ,'回正':'Reset','远一点':'Further','近一点':'Closer'
      ,'收藏':'Shelf','用在这里':'Use here','拼接':'Splice'
      // UX-PLAN-1220 (ux-words): what the director says, its four kinds, the moves and what each one does
      ,'导演改好了':'Director changed it','导演想这样改':'Director suggests','导演问你':'Director asks','导演先替你选了':'Director chose for you','导演说一声':'Director notes'
      ,'行':'OK','不行，我来圈':'Not right, let me circle','要':'Yes','不要':'No','可以改':'Change it','改成要':'Yes after all','选一个':'Pick one','看改好的这一版':'See that cut'
      ,'记下了，还没发给导演':'Noted. Not sent to the director yet','好，这条过了':'OK, this one is done','好，不改这里':'OK, this stays as it is','圈出哪里不行，写一句':'Circle what is wrong and write a line'
      ,'还没发':'Not sent','已发':'Sent','改好了':'Done','没要':'Declined','你说行':'You OK’d it','你说不行':'You sent it back','等你回':'Waiting on you'
      ,'导演对你说的话':'What the director told you','他改好了什么、想怎么改、要你选什么，都在这里。':'What he changed, what he suggests and what he asks you, all here.'
      ,'导演还没说话。他有话时，这盏灯会亮。':'Nothing from the director yet. This lamp lights when he has something.'
      ,'等你回的':'Waiting on you','还没发给导演的':'Not sent to the director yet','告诉你一声的':'For your information','以前的':'Earlier'
      ,'最新这一版':'Latest cut','更早的一版':'An earlier cut','这是上一版':'This is from the previous cut','这是更早的一版':'This is from an earlier cut','的话，画面已经换到那一版。':'. The picture now shows that cut.','回最新这一版':'Back to the latest cut'
      ,'导演有话时自动弹出来':'Pop up when the director has something','导演：{n} 件事等你回':'Director: {n} waiting on you','下一条':'Next one','先收起，回头在「导演」里看':'Put away; it stays under Director'
      ,'我的片子':'My films','只看片子，收起两边':'Just the film: fold both sides','退出专注':'Leave focus','回到平常的样子':'Back to the usual layout','专注：只看片子，收起两边':'Focus: just the film, both sides folded','和导演说话':'Talk to the director'
      // UX-PLAN-1220 (ux-words) second block: 设定, the sample wall, the head, the tool row, the names of his things
      ,'设定':'Look book','已定':'Set','待选':'To pick'
      ,'{n} 项待选':'{n} to pick','：这部片里人物、地方和感觉的样子':': how the people, places and mood of this film look','这部片里的人物、地方和感觉长什么样。导演之后每个镜头都照这些来。':'How the people, places and mood of this film look. The director follows these in every shot.'
      ,'返回全部设定':'Back to the look book','给『{name}』选一个样子':'Pick a look for “{name}”','导演：':'Director: '
      ,'点一张放大看，看中了再定。':'Press one to see it large; settle when you like it.','就用这张':'Use this one','换成这张':'Switch to this one'
      ,'现在用的就是这张':'This is the one in use','放大看第 {n} 张':'See picture {n} large','上一张':'Previous picture'
      ,'下一张':'Next picture','收起大图':'Close the large picture','用这个样子':'Use this look'
      ,'也用这个样子':'Use this look too','不用这个了':'Stop using it','先不看了':'Stop looking'
      ,'已用':'In use','只是看看，还没算数':'Just looking. Nothing is set yet','正在看「{name}」，还没算数。':'Looking at “{name}”. Nothing is set yet.'
      ,'已经用了「{name}」':'Using “{name}”','最多选两张，导演会取中间':'Two at most; the director meets them halfway','点一张，在画面上看看效果；看中了再按「用这个样子」。':'Press one to see it on the picture; press “Use this look” when you like it.'
      ,'点名字选一个听听；听中了再按「用这个样子」。':'Press a name to hear it; press “Use this look” when you like it.','导演正在出{look}小样，好了会出现在这里。你可以先做别的。':'The director is making {look} samples. They will show here; carry on meanwhile.','这个镜头还没有{look}小样。让导演出几个给你挑？':'No {look} samples for this shot yet. Ask the director for a few to choose from?'
      ,'让导演出小样':'Ask for samples','这个镜头：':'This shot:','返回整片':'Back to the film'
      ,'不选这个镜头了':'Unselect this shot','收藏这个镜头，别的片也能用':'Keep this shot: you can use it in other films'
      ,'导演没动静':'Director is quiet','{n} 分钟前：{say}':'{n} min ago: {say}','导演 {n} 分钟没动静':'No sign from the director for {n} min','你在看第 {n} 版':'You are on cut {n}','导演出了样子给你挑 · {n} 项':'The director has looks for you to choose · {n}','画面已换到上一版':'Now showing the previous cut','画面已换到更早的一版':'Now showing an earlier cut','全部设定':'All references','人物、地方和感觉的样子，导演每个镜头都照这些来。':'How the people, places and mood look. The director follows these in every shot.','正在听「{name}」，还没算数。':'Listening to “{name}”. Not chosen yet.','「{name}」':'“{name}”','定稿 · 还没发':'Final · not sent','用这个角度':'Use this angle','现在用的':'In use','之前一版':'Earlier take','故事：这部片讲什么':'Story: what this film is about','导演对这个镜头有话，在右上角的灯里':'The director has something on this shot: see the lamp, top right','导演还在检查这一版':'The director is still checking this cut','第一次换角度，要先下载一个工具（约 100 兆），只下这一次':'The first change of angle downloads a tool (about 100 MB), once only','拖一拖，换个机位看这个镜头':'Drag to see this shot from another angle','给这个镜头换个画风：看导演出的小样':'Another style for this shot: see the director’s samples'
      ,'给这个镜头换个色调：看导演出的小样':'Another grade for this shot: see the director’s samples','换成一天里的另一个时间：看导演出的小样':'Another time of day: see the director’s samples','给这个镜头换个声音：听导演出的小样':'Another sound for this shot: hear the director’s samples'
      ,'喜欢这个镜头：以后多来点这样的':'Like this shot: more like it','不喜欢这个镜头：以后少来点这样的':'Dislike this shot: less like it','你说过：这个镜头多来点':'You said: more like this shot'
      ,'你说过：这个镜头少来点':'You said: less like this shot','你给这个镜头挑过小样':'You picked a sample for this shot','导演正在给这个镜头出小样':'The director is making samples for this shot'
      ,'导演出的小样到了，点这个镜头去挑':'Samples are in. Press this shot to choose','这个镜头拍过几种，点开换一种':'This shot has other takes. Open to switch','你给这个镜头换过角度':'You changed the angle of this shot'
      ,'你改过这个镜头里的字':'You changed words in this shot','导演对这个镜头有话，在右上角「导演」里':'The director has something on this shot. See Director, top right','第 {n} 版':'Cut {n}'
      ,'（最新）':' (latest)','（定稿）':' (final)','。点开：换一版看、拆参考、设为定稿':'. Open to switch cuts, study a video, or mark final'
      ,'这部片的每一版':'Every cut of this film','导演每改一次就多一版。点一版就看那一版。':'Each round of changes makes a new cut. Press one to watch it.','把正在看的这一版存到电脑上':'Save the cut you are watching to this computer'
      ,'设为定稿':'Mark as final','这一版已经是定稿':'This cut is already final','告诉导演：这一版就是最后一版':'Tell the director this cut is the last one'
      ,'这一版和上一版并排着看':'See this cut and the previous one side by side','你在这一版上圈过、说过的':'What you marked and said on this cut','在画面上圈出要改的地方，再写一句':'Circle what to change on the picture, then write a line'
      ,'在画面上圈出要改的地方，写一句给导演':'Circle what to change on the picture and write the director a line','改字：':'Words: ','（删掉）':'(removed)'
      ,'第 {n} 个镜头':'shot {n}','回看点：':'Look-back: ',' 这里':' here'
      ,'圈了一处：':'Circled: '
      ,'多停半秒':'Hold half a second longer','上一个镜头':'Previous shot','下一个镜头':'Next shot'
      ,'等第一版片子出来就能圈':'You can mark once the first cut is in','等有了两版才能比':'Compare needs two cuts','等第一版片子出来就能放':'Nothing to play until the first cut is in'
      ,'导演有话时，这盏灯会亮':'This lamp lights when the director has something for you','导演有话等你回。点开看看。':'The director is waiting on you. Open it to see.','导演请你给片子定几样设定。点开挑一挑。':'The director asks you to settle a few looks. Open to choose.'
      // the first screen and 怎么用 (17-guide.js)
      ,'怎么用':'How it works','说出你想拍什么，AI 导演替你做成短片。':'Say what you want to film. The AI director makes it into a short.'
      ,'说一句想拍什么':'Say what you want to film'
      ,'导演做出第一版':'The director makes a first cut'
      ,'圈、挑、拖，再按发送':'Circle, choose, drag, then send'
      ,'在右边的输入口里打字，按发送。':'Type it in the box on the right and press send.','要等一阵。做好了，片子出现在中间。':'It takes a while. When it is done the film appears in the middle.','想挪人、转镜头，点「白模」直接拖。都是先记下，按了发送导演才收到。':'To move someone or turn the camera, press “White model” and drag. It is all only noted until you press send.'
      ,'这台电脑可以做片了':'This computer is ready to make films','稍后再说':'Later','：':': ','，导演做不出画面。':': the director cannot make pictures.'
      ,'楼下新开的咖啡店，暖一点':'A new corner café, warm','这里再亮一点':'Brighter here'
      ,'还有东西没配好，导演可能做不出画面。':'Something is not set up; the director may not be able to make pictures.'
      ,'去配置':'Set up'
      ,'开第一部片':'Start your first film','开一部新片':'Start a new film','把提示再出一遍':'Show the hints again','好，提示会再出现':'Done: hints will show again'
      ,'给片子取个名字，按回车':'Name the film, press Enter'
      ,'片子好了。先看一遍；哪里想改，暂停后点「圈一下」。':'The film is ready. Watch it once; to change something, pause and press “Circle”.'
      // 模型 (16-models.js); the host's own sentences (host/models.js) are translated here too
      ,'模型':'Models'
      ,'可以做片了':'Ready to make films','还差一步':'One step to go','还差 {n} 步':'{n} steps to go','还有东西没配好':'Something is not set up','导演可能做不出画面。':'The director may not be able to make pictures.'
      ,'在下面填一把密钥，导演才做得出画面。':'Add a key below so the director can make pictures.','装好之前查不了哪些能做；密钥可以先填。':'Until it is installed the list cannot be checked; you can still add keys.'
      ,'改用 {name}':'Use {name}','这台电脑用不了':'This computer is not supported','看原因':'See why','这台电脑的配置刚变过，已经重新查了一遍。':'This computer’s setup just changed; it has been checked again.','现在改不了，刷新页面后再试。':'This cannot be changed now. Reload the page and try again.','没改成，过一会儿再试。':'It did not change. Try again in a moment.'
      ,'没填':'No key','能用':'Works','没通过':'Failed','正在测':'Testing','{a}没开通':'{a}: not enabled','视频':'Video','转文字':'Speech to text','按用途分开填':'One key per use','全部能力和工具':'All abilities and tools'
      ,'不是在这里填的，这里不能换、不能删。':'Not added here, so it cannot be replaced or removed here.'
      ,'导演能做什么':'What the director can do','还缺 {n} 样，导演做不出画面。':'{n} missing: the director cannot make pictures.','模型服务':'Model services','这台电脑上的工具':'Tools on this computer'
      ,'有了':'Ready','部分':'Partly','还没有':'Missing','暂时不能用这项能力。':'Not available for now.','还查不了':'Cannot check yet','走 {p}':'via {p}','、':', '
      ,'密钥':'Key','把密钥粘贴到这里':'Paste the key here','保存':'Save','正在存':'Saving','已填':'Saved','换一把':'Replace','正在删':'Removing','不删':'Keep'
      ,'删掉这把密钥？':'Remove this key?','这台机器上已经有了':'Already on this computer','拿到的是出图、视频各一把时，在这里分开填':'If you were given one key for images and another for video, enter them here'
      ,'出图专用密钥':'Image key','视频专用密钥':'Video key','被拒':'Access denied'
      ,'出图：通过。':'Image access confirmed.','出图：这把密钥没开通。':'Image access is not enabled for this key.','出图：密钥无效。':'Invalid image key.','出图：暂时无法确认。':'Could not verify image access.'
      ,'这把 Mopass 密钥没有开通出图模型。请找给你密钥的人开通，或在「模型」里另填一把出图专用密钥。':'This Mopass key lacks image access. Ask whoever gave you the key to enable it, or add an image key in Models.'
      ,'这把 Mopass 密钥没有开通视频模型。请找给你密钥的人开通，或在「模型」里另填一把视频专用密钥。':'This Mopass key lacks video access. Ask whoever gave you the key to enable it, or add a video key in Models.'
      ,'测一下':'Test','只问一下密钥能不能用，不生成，不花钱':'Only asks whether the key works: nothing is generated, nothing is charged'
      ,'正在问对方，可能要等半分钟':'Asking the service; this can take half a minute','不等了':'Stop waiting'
      ,'没查到这台电脑的情况。':'Could not check this computer.','再查一次':'Check again','正在检查这台电脑':'Checking this computer'
      ,'这不像一把密钥：要完整的一行，中间不能有换行。请重新粘贴。':'That does not look like a key: it must be one whole line with no line breaks. Paste it again.'
      ,'这一家还没有密钥，先填一把再测。':'No key for this service yet: add one, then test.','这台电脑还没装 uv，现在测不了。装法在下面「这台电脑上的工具」里。':'uv is not installed on this computer, so it cannot test now. See “Tools on this computer” below.'
      ,'这一项现在存不了，刷新页面后再试。':'This cannot be saved now. Reload the page and try again.','没找到这一家，刷新页面后再试。':'Service not found. Reload the page and try again.','没成功，过一会儿再试。':'It did not work. Try again in a moment.'
      ,'去 {u} 申请密钥。':'Get a key at {u}.','密钥找给你网关地址的人要。':'Ask whoever gave you the gateway address for a key.'
      ,'出图':'Image generation','没有它，导演做不出新画面':'Without it the director cannot make new pictures','改图':'Image editing','不能照着参考图改画面':'Cannot change a picture from a reference'
      ,'让图片动起来':'Image to video','不能把选好的图拍成视频':'Cannot turn chosen pictures into video','指定开头和结尾':'First and last frame','不能指定视频从哪张图变到哪张图':'Cannot set which picture a video starts and ends on'
      ,'只改圈里一处':'Circled area editing','圈出来的一处要整镜重拍，别处可能跟着变':'A circled spot means reshooting the whole shot, and other parts may change too','按文字拍视频':'Text to video','要先准备图片才能拍视频':'Pictures are needed first to make video','配乐':'Music','需要自己提供音乐':'You provide the music','音效':'Sound effects','需要自己提供声音素材':'You provide the sounds'
      ,'配音':'Voice-over','需要自己录旁白':'You record the narration','把语音转成文字':'Speech to text','不能自动听写对白':'Cannot transcribe dialogue'
      ,'中文字体':'Chinese fonts','Chrome（只在录界面时需要）':'Chrome (only for recording screens)','Codex（也可以用来出图）':'Codex (can also make pictures)'
      ,'到 astral.sh/uv 安装 uv，再重开应用。':'Install uv from astral.sh/uv, then reopen the app.','到 ffmpeg.org 下载并安装完整版。':'Download and install the full build from ffmpeg.org.','请在系统字体册里安装中文字体。':'Install a Chinese font in the system font book.'
      ,'到 google.com/chrome 安装 Chrome。':'Install Chrome from google.com/chrome.','到 nodejs.org 安装长期支持版。':'Install the LTS version from nodejs.org.','请安装 Codex 并登录。':'Install Codex and sign in.'
      ,'密钥能用。':'The key works.','对方没接受这把密钥，请检查密钥和权限。':'The service did not accept this key. Check the key and its permissions.','这家不提供免费检查，暂时不能确认密钥能不能用。':'This service has no free check, so the key cannot be confirmed for now.'
      ,'没连上，请检查网络后再试。':'Could not connect. Check the network and try again.','对方暂时没法确认，请稍后再试。':'The service cannot confirm right now. Try again later.'
      ,'回去看片子':'Back to the film','这部片讲什么：导演写的故事，一段一段排在这里':'What this film tells: the director’s story, laid out part by part'
      ,'设定「{name}」：用第 {n} 张':'Look “{name}”: picture {n}'
      ,'已经在要发的话里，点一下去看':'Already in your message — click to see it'
      ,'没连上这部片的导演，仍可看片和直接改。':'The director is unavailable. You can still watch and edit here.','重新连接':'Reconnect'
      ,'改视频和图文':'Edit video & pages','一张图做短片':'Make a film from a photo','视频和图文':'Video & pages','下载视频':'Save MP4','直接改':'Edit here','第 {n} 镜 · 第 {n} 页':'Shot {n} · Page {n}'
      ,'商品名':'Product','标题':'Headline','说明':'Caption','换商品':'Change product','重新选图':'Choose again','选商品图':'Choose a photo','用回原商品':'Original product','确认制作时，图片才会传到这台改片机。':'Only sent to the editing machine when you make the film.'
      ,'换商品会沿用节奏，重新填写文案。':'A new product keeps the timing and needs new copy.','旧版保留，改字会同步到视频和图文。':'Your edits apply to the video and pages. Older versions stay.'
      ,'已锁定，不会改动。':'Locked. No changes.','先做解锁版，再改这页。':'Save an unlocked version to edit this page.','锁定':'Lock','解锁':'Unlock','取消解锁':'Keep locked','已锁定':'Locked','放弃这次修改？':'Discard these changes?','继续改':'Keep editing','放弃修改':'Discard'
      ,'请缩短':'Shorten this','一句说明，约 24 字以内':'A short line, up to 41 letters','约 15 字以内':'Up to 25 letters','正在读图…':'Reading image…','正在做视频和图文，请稍候…':'Making your film and pages…','正在制作…':'Making…','做成新版':'Make new version','做第一版':'Make first version'
      ,'保留原版，不发给导演。':'Keeps the original. Nothing sent to the director.','5 秒无声短片和两页图文，不用密钥。':'5 seconds, silent, plus two pages. No key needed.'
      ,'这版的工程没读出来，请关掉再打开。':'Cannot open the project. Close and reopen.','请选一张较小的 JPG 或 PNG。':'Choose a smaller JPG or PNG.','已有新版。请先回去看，原稿还在。':'A newer version is available. Look at it first.','正在出片，等上一版做好再试。':'An export is in progress. Try again after it finishes.'
      ,'请换一张不同的商品图。':'Pick a different product photo.','请检查每行字数和锁定状态。':'Check line length and locks.','没有做完，请检查 Chrome、FFmpeg 和空间后重试。':'Check Chrome, FFmpeg and available space, then retry.','暂时没收到结果，先看版本列表再试。':'No response. Check the versions before retrying.'
      ,'节拍词':'Cue','选填 · 从说明中选词':'Optional · Select text','设为节拍词':'Use as cue','按字数估算节拍词出现的时间，不识别语音。':'Cue timing is estimated from text length, not speech.'
      ,'节拍词要和说明中的原文一致':'Use the exact words in the caption','节拍词出现多次，请多选几个字':'This phrase repeats. Select a longer one.','第 {n} 镜：请检查节拍词':'Check the cue in shot {n}'
      ,'试三个开场':'Try three openings','开场 1 用上面的文案，后面的镜头不变。':'Opening 1 uses the text above. Later shots stay the same.','开场 {n}':'Opening {n}','请先解锁第 1 镜':'Unlock shot 1 first'
      ,'请补全开场 {n} 的标题和说明':'Add a headline and caption to opening {n}','开场 {n}：请检查节拍词':'Check the cue in opening {n}','开场 {n} 重复了，请换个说法':'Opening {n} repeats another. Try different wording.'
      ,'三版分别保存':'Each cut is saved separately','这次不做另两个开场':'The other two openings will be skipped','做三版':'Make three cuts','已保留前 {n} 版。其余未完成，可先复制文案。':'Kept {n} of 3 cuts. Copy the unfinished text before leaving.','查看成片':'View result'
      ,'无声试拍':'Silent cut','跟口播拍':'Cut to speech','改口播和画面':'Edit voice & visuals','口播':'Speech','主画面':'Main shot','特写':'Close-up','提示音':'Cue sound'
      ,'标题限一行，1–20 字':'Headline: one line, 1–20 characters','字幕限一行，1–54 字':'Caption: one line, 1–54 characters','节拍词限一行，1–24 字':'Cue: one line, 1–24 characters'
      ,'请用字幕里的原词':'Choose exact words from the caption','请选择口播':'Choose a speech recording','请选择主画面':'Choose a main shot','字幕':'Caption','从字幕中选词':'Select in caption'
      ,'口播画面':'From speech video','沿用这版':'Keep current','选填':'Optional','选择文件':'Choose file','换素材':'Replace file','移除素材':'Remove file','用口播画面':'Use speech video'
      ,'字幕位置':'Caption position','上方':'Top','下方':'Bottom','口播语言':'Speech language','自动':'Auto','中文':'Chinese','英语':'English'
      ,'已在本机识别参考原声，成片按新口播对齐。':'Reference speech recognized locally. The cut will follow your new recording.','参考只用了画面，成片按新口播对齐。':'Only the reference visuals were used. The cut will follow your recording.'
      ,'每镜选一段口播，字幕填原话。节拍词在字幕里只写一次，口播里只说一次。':'Choose one recording per shot. Enter the spoken line as the caption. Use the cue exactly once in both.'
      ,'文件格式 · 每个 ≤24 MiB':'File formats · 24 MiB max each','口播：WAV、MP3、M4A、MP4、MOV。配乐：WAV、MP3、M4A。主画面和特写：PNG、JPG、MP4、MOV。':'Speech: WAV, MP3, M4A, MP4, MOV. Music: WAV, MP3, M4A. Main shot and close-up: PNG, JPG, MP4, MOV.'
      ,'处理中…':'Processing…','正在上传':'Uploading','正在对齐口播并制作…':'Aligning speech and rendering…','已做成新版':'Cut ready','节拍词在各段口播中的时间':'Cue times in each recording','未收到词时':'Timing unavailable'
      ,'复用识别':'Speech reused','新识别':'Speech analyzed','复用画面':'Render reused','新渲染':'New render'
      ,'请检查素材格式、字幕和节拍词。':'Check file types, captions and cues.','没有听到人声，请换一段清晰的口播。':'No speech detected. Choose a clearer recording.'
      ,'没听到节拍词，请核对原话或换一段口播。':'Cue not found. Check the phrase or replace the recording.','听到多次节拍词，请选一段只说一次的原话。':'Cue repeated. Choose a phrase spoken only once.'
      ,'本地语音模型不可用，请检查安装后重试。':'Local speech model unavailable. Check the installation and retry.','制作没成功，请检查素材和改片机后重试。':'Could not finish. Check the files and editing machine, then retry.'
      ,'参考或版本已更新，请重新打开。':'Reference or version changed. Reopen to continue.','格式不支持或文件超过 24 MiB，请重新选择。':'Unsupported format or file over 24 MiB. Choose another file.'
      ,'这次参考已发或排着，不用再发':'This reference was sent or queued. No need to send it again.','参考已更新，请重新加入':'The reference has changed. Add it again.','会话已变更，请重新加入':'The chat has changed. Add it again.'
      ,'拼法和导演的一样了，已从要发的话里拿掉':'Same as the director’s cut now, so it was taken out of your message','在第 {n} 版时出的':'Made for cut {n}','已发，等导演出小样':'Sent. Waiting for the director’s samples','改成：':'Change to: '
    }
    const zh = {...Object.fromEntries(Object.keys(en).map(k=>[k,k])),panel:'Clapperboard'}
    const url = (path, params) => new URL('api/clapperboard.' + path + (params ? '?' + new URLSearchParams(params) : ''), document.baseURI).href
    async function request(path, params, body) {
      const r = await fetch(url(path, params), body ? {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)
      } : {cache:'no-store'})
      const data = await r.json()
      // An answer can carry a `code` instead of an `error` (409 already_sent); the thrown error keeps it.
      // A plain `null` is an answer too (no cut kept): it is not an error and has no fields to read.
      if (!r.ok || data?.error) throw Object.assign(new Error(data?.error || data?.code || r.status), {code: data?.code || data?.error})
      return data
    }
    const post = (path,body) => request(path,null,body)
    const div = (className,...children) => h('div',{className},...children)
    const span = (className,...children) => h('span',{className},...children)
    const cut = text => h('span',{className:'cut',title:text},text)
    const btn = (label,onClick,className='',props={}) => h('button',{type:'button',className,onClick,...props},label)
    // The option the director leans to: an index into the options now, a label in older cuts.
    const leans = (q,label,i) => typeof q?.suggest==='number' ? i===q.suggest : label!=null && label===q?.suggest
    const leaning = q => {const s=q?.suggest,o=typeof s==='number'?q.options?.[s]:s;return o==null?null:o.label??o}
    // What an inbox item is on this page: its key, which changes when the director says something new about it.
    const keyOf = i => i.key || i.id
    const seenBody = (film,item) => item.key ? {film,keys:[item.key]} : {film,ids:[item.id]}
    const stamp = iso => {
      const d = new Date(iso), today = new Date(), yesterday = new Date()
      yesterday.setDate(today.getDate()-1)
      const day = [today,yesterday].findIndex(x => x.toDateString()===d.toDateString())
      return (day<0 ? (d.getMonth()+1)+'/'+d.getDate() : t(day?'昨天':'今天'))+' '+pad(d.getHours())+':'+pad(d.getMinutes())
    }
    // 「今天」「昨天」看的是本地日期。页面开着跨过午夜时，用到 stamp 的地方要重画一次：定到下一个本地午夜，到点
    // 通知订着的人；从后台回来时再核一次日期（后台的定时器可能被拖延）。每 10s 的轮询不参与这件事。
    const midnightWatch = new Set()
    let midnightTimer = 0, midnightDay = ''
    const dayKey = d => d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate()
    function midnightAt() {
      const d = new Date()
      midnightDay = dayKey(d)
      clearTimeout(midnightTimer)
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
      midnightTimer = setTimeout(() => {
        midnightTimer = 0
        const now = new Date(), k = dayKey(now)
        if (k !== midnightDay) { midnightDay = k; midnightWatch.forEach(fn => { try { fn() } catch {} }) }
        if (midnightWatch.size) midnightAt()
      }, Math.max(1000, next.getTime() - d.getTime() + 50))
    }
    const midnightWake = () => {
      if (document.hidden || !midnightWatch.size) return
      const k = dayKey(new Date())
      if (k !== midnightDay) { midnightDay = k; midnightWatch.forEach(fn => { try { fn() } catch {} }); midnightAt() }
    }
    function useMidnight() {
      const [, bump] = React.useReducer(n => n + 1, 0)
      useEffect(() => {
        const f = () => bump()
        midnightWatch.add(f)
        if (midnightWatch.size === 1) { midnightAt(); document.addEventListener('visibilitychange', midnightWake) }
        return () => {
          midnightWatch.delete(f)
          if (!midnightWatch.size) { clearTimeout(midnightTimer); midnightTimer = 0; document.removeEventListener('visibilitychange', midnightWake) }
        }
      }, [])
    }
    const match = (s,q) => s.toLowerCase().includes(q.trim().toLowerCase())
    const limit = (x,a,b) => Math.max(a,Math.min(x,b))
    const nameOf = s => s.title || t('新会话')
    const paths = {
      back:'M15 5l-7 7 7 7', next:'M9 5l7 7-7 7', down:'M5 9l7 7 7-7', add:'M12 4v16M4 12h16',
      settings:'M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
      filmFile:'M2 6q0-2 2-2h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2zM10 9l5 3-5 3z',
      close:'M6 6l12 12M18 6L6 18', trash:'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6', undo:'M9 5L3 11l6 6M4 11h11q6 0 6 8',
      search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
      expand:'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',fold:'M10 4v6H4m16 0h-6V4m0 16v-6h6M4 14h6v6',
      more:'M5 12h.5m6.3 0h.5m6.3 0h.5',compare:'M4 5h16v14H4zM12 2v20',
      check:'M4 12l5 5L20 6', pen:'M3 21l5-1L21 7l-4-4L4 16zM14 6l4 4',
      left:'M5 5v14m14-13L9 12l10 6Z',right:'M19 5v14M5 6l10 6-10 6Z',
      volume:'M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6m3-9q6 6 0 12',
      mute:'M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5',
      chat:'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',swap:'M3 12l4-4m-4 4 4 4m14-4-4-4m4 4-4 4',
      star:'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
      archive:'M3 4h18v5H3zM5 9v11h14V9m-10 4h6',picture:'M3 5h18v14H3zM3 16l5-5 5 5 3-3 5 5M15.5 9h.01',
      download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4'
    }
    function icon(id) {
      return h('svg',{className:'cb-icon-'+id,width:19,height:19,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:id==='more'?3:1.8,strokeLinecap:'round',strokeLinejoin:'round'},h('path',{d:paths[id]}))
    }
    // The director's lamp: the same 24 grid, 1.8 line and round ends as icon(), with 4 to spare on every side for
    // the rays, so at 25px the bulb is exactly as big as a 19px icon. The base leans like the clapper stripes.
    const bulb={
      glass:'M9.5 16.6C9.5 15.6 8.48 14.59 7.6 13.78A6.5 6.5 0 1 1 16.4 13.78C15.52 14.59 14.5 15.6 14.5 16.6',
      base:'M9.3 18.7l5.4-.6M10.1 21.45l3.8-.42',shine:'M8.06 8.31A4 4 0 0 1 10.31 5.37',
      rays:'M3.6 9H1.8M6.06 3.06 4.79 1.79M12 .6v-1.8M17.94 3.06l1.27-1.27M20.4 9h1.8'
    }
    function LampIcon({lit}){
      return h('svg',{className:'cb-bulb'+(lit?' lit':''),width:25,height:25,viewBox:'-4 -4 32 32','aria-hidden':true,fill:'none',
        stroke:'currentColor',strokeWidth:1.8,strokeLinecap:'round',strokeLinejoin:'round'},
        lit&&h('path',{className:'cb-rays',d:bulb.rays}),h('path',{className:'cb-glass',d:bulb.glass}),
        lit&&h('path',{className:'cb-shine',d:bulb.shine}),h('path',{d:bulb.base}))
    }
    // ------------------------------------------------------------------ the failure notice
    // Every 「没成功」 is one notice: the pill that used to sit at the top left of the board (over the films switch and
    // the title) and stayed until × was pressed. It now floats where nothing can be pressed and goes on its own: six
    // seconds, the clock held while the pointer or focus rests on it, and started over — with a small nudge — when a
    // fresh failure comes in. The 重试 kind does not go by itself (and 「成片不在了」 is a placeholder, not this).
    // The clock is a pure step function so test/toast.test.js can run it without a DOM.
    const NOTICE_MS=6000
    const noticeIdle=()=>({shown:false,gen:0,left:0,deadline:0,held:false})
    // action: {type:'fail'} a fresh failure | {type:'hold',held} pointer/focus on or off it | {type:'expire'} the timer fired
    function noticeStep(s,action,now){
      if(action.type==='fail')return {shown:true,gen:s.gen+1,left:NOTICE_MS,deadline:now+NOTICE_MS,held:false}
      if(action.type==='hold'){
        if(!s.shown||s.held===!!action.held)return s
        return action.held?{...s,held:true,left:Math.max(0,s.deadline-now)}:{...s,held:false,deadline:now+s.left}
      }
      if(action.type==='expire'){
        if(!s.shown||s.held||now<s.deadline)return s
        return {...s,shown:false,left:0}
      }
      return s
    }
    // The notice names the reason when the Host gave one he can act on. Anything else stays the short 「没成功」.
    function noticeSay(err){
      return ({
        no_session:'这部片还没有导演，先选一个或新建一个',
        no_session_api:'DSH 还没准备好，等几秒再试',
        no_workspace_api:'DSH 还没准备好，等几秒再试',
        composer:'没能放进导演的输入框，再试一次',
        angle_first:'工具没下载成，看看网络，再点一次「换个角度」',
        angle:'这一帧没准备好，再点一次「换个角度」',
        angle_tool:'电脑上少装了一样工具，跟导演说一声，让它装好'
      })[err?.code]||'没成功'
    }
    function Notice({err,onClose,retry}){
      const [,paint]=React.useReducer(n=>n+1,0)
      const clock=useRef(null)
      if(!clock.current)clock.current={...noticeIdle(),err:null}
      // A new Error object is a new failure: show it again, start the six seconds over, and bump gen so the nudge replays.
      if(clock.current.err!==err)clock.current={...noticeStep(clock.current,{type:'fail'},Date.now()),err}
      const s=clock.current
      useEffect(()=>{
        if(!s.shown||s.held||retry)return
        const timer=setTimeout(()=>{
          clock.current={...noticeStep(clock.current,{type:'expire'},Date.now()),err}
          onClose?.()
          paint()
        },Math.max(0,s.deadline-Date.now()))
        return ()=>clearTimeout(timer)
      },[s.gen,s.held,s.deadline,retry])
      const hold=held=>()=>{
        if(retry)return
        const cur=clock.current,next=noticeStep(cur,{type:'hold',held},Date.now())
        if(next!==cur){clock.current={...next,err};paint()}
      }
      if(!s.shown)return null
      return h('div',{key:s.gen,className:'cb-notice'+(s.gen>1&&!retry?' cb-notice-again':'')+(retry?' cb-notice-wait':''),role:'alert',
          onPointerEnter:hold(true),onPointerLeave:hold(false),onFocus:hold(true),onBlur:hold(false)},
        span('cb-notice-text',t(noticeSay(err))),
        retry?btn(t('重试'),retry,'cb-notice-act'):btn(icon('close'),onClose,'cb-notice-x',{title:t('关闭'),'aria-label':t('关闭')}))
    }
