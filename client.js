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
      ,'你有 {n} 条还没发给导演':'{n} not sent to the director yet','{n} 条没发':'{n} not sent','看看':'Show','新的一版好了 · 第 {n} 版':'A new cut is ready · cut {n}'
      ,'导演回话了：没改成':'The director replied: not changed','导演回话了：有 {n} 条没改成':'The director replied: {n} not changed','导演有 {n} 件事等你回':'The director is waiting on you for {n}','说一句想拍什么，按发送':'Say what you want to film, then press send'
      ,'还没发给导演的':'Not sent yet','这些只是先记下了。按右边输入口的发送，导演才收到。':'These are only noted. The director gets them when you press send in the box on the right.','删掉这条':'Delete this','你写的一段话':'Something you wrote'
      ,'导演没改成':'Not changed','再说一句':'Say more','导演说：':'Director: ','好，知道了':'OK, noted'
      ,'说完按发送，导演做第一版，可能要等半小时左右。做的时候这里会写着做到哪了，做好了片子出现在这里。':'Press send and the director makes a first cut; it can take half an hour or so. While it works, this says how far it has got; the film appears here when it is done.'
      ,'片子':'Films','专注':'Focus','复制':'Duplicate','删除':'Delete','最近删除':'Recently deleted'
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
      ,'（最新）':' (latest)','（定稿）':' (final)','。点开：换一版看、拆参考、下载、设为定稿':'. Open to switch cuts, study a video, download, or mark final'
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
      ,'在右边的输入口里打字，按发送。':'Type it in the box on the right and press send.','要等一阵。做好了，片子出现在中间。':'It takes a while. When it is done the film appears in the middle.','这些只是先记下，按了发送导演才收到。':'These are only noted; the director gets them when you press send.'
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
      ,'中文字体':'Chinese fonts','Chrome（只在录界面时需要）':'Chrome (only for recording screens)','Blender（做三维画面时用）':'Blender (for 3D pictures)','Codex（也可以用来出图）':'Codex (can also make pictures)'
      ,'到 astral.sh/uv 安装 uv，再重开应用。':'Install uv from astral.sh/uv, then reopen the app.','到 ffmpeg.org 下载并安装完整版。':'Download and install the full build from ffmpeg.org.','请在系统字体册里安装中文字体。':'Install a Chinese font in the system font book.'
      ,'到 google.com/chrome 安装 Chrome。':'Install Chrome from google.com/chrome.','到 blender.org 安装 Blender。':'Install Blender from blender.org.','到 nodejs.org 安装长期支持版。':'Install the LTS version from nodejs.org.','请安装 Codex 并登录。':'Install Codex and sign in.'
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
        composer:'没能放进导演的输入框，再试一次'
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
    // ------------------------------------------------------------------ the mark
    // CLAPPER [board] BOARD: the board is the plugin's icon and sits in the name as a letter would. Drawn by Astra
    // (dev/mock/mark, version 01, the owner's pick 12-19); letters are Space Grotesk Bold (OFL) turned into outlines.
    const MARK_BODY="M1.5 10H22.5V19Q22.5 22.5 19 22.5H5Q1.5 22.5 1.5 19ZM5 13.5V19H19V13.5Z"
    const MARK_BAR="M1.5 10V7Q1.5 6 2.5 6H7L4.5 10ZM7.5 10L10 6H15L12.5 10ZM15.5 10L18 6H21.5Q22.5 6 22.5 7V10Z"
    const MARK_LEFT=["M282 964Q152 964 76.0 891.5Q0 819 0 684V516Q0 381 76.0 308.5Q152 236 282 236Q411 236 481.5 306.5Q552 377 552 500V506H422V496Q422 434 387.5 394.0Q353 354 282 354Q212 354 172.0 397.0Q132 440 132 514V686Q132 759 172.0 802.5Q212 846 282 846Q353 846 387.5 805.5Q422 765 422 704V686H552V700Q552 823 481.5 893.5Q411 964 282 964Z", "M658 950V250H790V830H1110V950Z", "M1162 950 1346 250H1576L1760 950H1624L1586 796H1336L1298 950ZM1367 674H1555L1470 333H1452Z", "M1838 950V250H2126Q2192 250 2242.5 276.5Q2293 303 2321.5 351.0Q2350 399 2350 465V479Q2350 544 2320.5 592.5Q2291 641 2240.5 667.5Q2190 694 2126 694H1970V950ZM1970 574H2113Q2160 574 2189.0 548.0Q2218 522 2218 477V467Q2218 422 2189.0 396.0Q2160 370 2113 370H1970Z", "M2448 950V250H2736Q2802 250 2852.5 276.5Q2903 303 2931.5 351.0Q2960 399 2960 465V479Q2960 544 2930.5 592.5Q2901 641 2850.5 667.5Q2800 694 2736 694H2580V950ZM2580 574H2723Q2770 574 2799.0 548.0Q2828 522 2828 477V467Q2828 422 2799.0 396.0Q2770 370 2723 370H2580Z", "M3054 950V250H3504V370H3186V537H3476V657H3186V830H3510V950Z", "M3615 950V250H3919Q3985 250 4034.0 273.0Q4083 296 4110.0 338.0Q4137 380 4137 437V449Q4137 512 4107.0 551.0Q4077 590 4033 608V626Q4073 628 4095.0 653.5Q4117 679 4117 721V950H3985V740Q3985 716 3972.5 701.0Q3960 686 3931 686H3747V950ZM3747 566H3905Q3952 566 3978.5 540.5Q4005 515 4005 473V463Q4005 421 3979.0 395.5Q3953 370 3905 370H3747Z"]
    const MARK_PLACE="translate(4257 120) scale(40)"
    const MARK_RIGHT=["M5337 950V834H5429V366H5337V250H5697Q5761 250 5808.5 271.5Q5856 293 5882.5 332.5Q5909 372 5909 427V437Q5909 485 5891.0 515.5Q5873 546 5848.5 562.5Q5824 579 5802 586V604Q5824 610 5850.0 626.5Q5876 643 5894.5 674.0Q5913 705 5913 755V765Q5913 823 5886.0 864.5Q5859 906 5811.5 928.0Q5764 950 5701 950ZM5561 830H5685Q5728 830 5754.5 809.0Q5781 788 5781 749V739Q5781 700 5755.0 679.0Q5729 658 5685 658H5561ZM5561 538H5683Q5724 538 5750.5 517.0Q5777 496 5777 459V449Q5777 411 5751.0 390.5Q5725 370 5683 370H5561Z", "M6287 964Q6155 964 6077.0 891.5Q5999 819 5999 684V516Q5999 381 6077.0 308.5Q6155 236 6287 236Q6419 236 6497.0 308.5Q6575 381 6575 516V684Q6575 819 6497.0 891.5Q6419 964 6287 964ZM6287 846Q6361 846 6402.0 803.0Q6443 760 6443 688V512Q6443 440 6402.0 397.0Q6361 354 6287 354Q6214 354 6172.5 397.0Q6131 440 6131 512V688Q6131 760 6172.5 803.0Q6214 846 6287 846Z", "M6601 950 6785 250H7015L7199 950H7063L7025 796H6775L6737 950ZM6806 674H6994L6909 333H6891Z", "M7277 950V250H7581Q7647 250 7696.0 273.0Q7745 296 7772.0 338.0Q7799 380 7799 437V449Q7799 512 7769.0 551.0Q7739 590 7695 608V626Q7735 628 7757.0 653.5Q7779 679 7779 721V950H7647V740Q7647 716 7634.5 701.0Q7622 686 7593 686H7409V950ZM7409 566H7567Q7614 566 7640.5 540.5Q7667 515 7667 473V463Q7667 421 7641.0 395.5Q7615 370 7567 370H7409Z", "M7892 950V834H7984V366H7892V250H8180Q8321 250 8394.5 321.5Q8468 393 8468 534V666Q8468 807 8394.5 878.5Q8321 950 8180 950ZM8116 830H8182Q8262 830 8299.0 788.0Q8336 746 8336 670V530Q8336 453 8299.0 411.5Q8262 370 8182 370H8116Z"]
    // In the host's sidebar the neighbours are line icons, so the board there is drawn in line too (dev/mock/mark/
    // icon-1-line.svg: the 24 grid, 1.5 line, round ends and corners, two stripes on the stick).
    function PanelIcon({ size }) {
      const s = size || 18
      return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M3 10.5H21V18.5A2.5 2.5 0 0 1 18.5 21H5.5A2.5 2.5 0 0 1 3 18.5Z' }),
        h('g', { transform: 'rotate(-13 3 10.5)' }, h('path', { d: 'M3 10.5V6.8A1 1 0 0 1 4 5.8H20A1 1 0 0 1 21 6.8V10.5Z' }), h('path', { d: 'M10.6 5.8 8 10.5M16.6 5.8 14 10.5' })))
    }
    // The little stage (dev/mock/mark/show.*, signed off by the owner 12-19; NOTES-show.md says what each part is):
    // the line under the name types a sentence, the whole name acts it out, the line is deleted, the next one comes.
    // One clock drives it: an act is a set of paused Web Animations whose currentTime is the act's own time, so a
    // hover holds a moment, a click hurries the act out, and the dev freeze (localStorage 'cb-mark-freeze' = 'act' or
    // 'act:ms') can stop any moment. Everything is built inside the component and taken down with it.
    const MARK_NS='http://www.w3.org/2000/svg'
    const MARK_SPRING='cubic-bezier(.34,1.56,.64,1)',MARK_OUT='cubic-bezier(.2,.8,.2,1)'
    const MARK_TYPE=45,MARK_DEL=18
    // The loop the owner signed off: still, lamp, red circle, white model, swap, pixels and the clap.
    const MARK_ROTATION=[0,1,2,3,4,7]
    // An act: text (a t() key), lead, pause, hold, gap, glyph(st), setup(st), build(st,L), paint(st,t,L); 06-mark-acts.js adds 1–4 and 7.
    const MARK_ACTS=[{text:'业余导演工作台',hold:3600}]
    function markEl(tag,attrs,...kids){const e=document.createElementNS(MARK_NS,tag);for(const k in attrs||{})e.setAttribute(k,attrs[k]);e.append(...kids);return e}
    function markDiv(cls,...kids){const e=document.createElement('div');e.className=cls;e.append(...kids);return e}
    function markRng(seed){
      let a=seed>>>0
      return ()=>{a=(a+0x6D2B79F5)>>>0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
    }
    // Any CSS colour as [r,g,b,a] 0–255, read back through a one-pixel canvas (the host's colours can be oklch or mixes).
    let markPixel
    function markRGBA(css){
      markPixel??=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
      markPixel.clearRect(0,0,1,1);markPixel.fillStyle='#000';markPixel.fillStyle=css;markPixel.fillRect(0,0,1,1)
      return [...markPixel.getImageData(0,0,1,1).data]
    }
    let markUid=0
    function markStage(root,act){
      const uid=++markUid,id=s=>'cb-mark-'+s+'-'+uid
      const art=root.querySelector('.cb-mark-art'),btn=root.querySelector('.cb-mark-btn')
      const cap=root.querySelector('.cb-mark-cap'),line=root.querySelector('.cb-mark-line'),caret=root.querySelector('.cb-mark-caret')
      const reduce=matchMedia('(prefers-reduced-motion: reduce)'),offs=[]
      const on=(target,type,fn,opt)=>{target.addEventListener(type,fn,opt);offs.push(()=>target.removeEventListener(type,fn,opt))}
      // Three layers, outermost first: word act (.wa) > letter act (.la) > letter hand (.l). Acts move the outer two,
      // the pointer the inner one, so a hover in the middle of an act adds to it. The board alike: .b3 / .ba / .bara
      // belong to the acts, .body / .bar to the hand. Lengths in the word are its own units (31.25 to a pixel).
      const word=markEl('svg',{class:'cb-mark-word',viewBox:'0 0 8468 1200',fill:'currentColor','aria-hidden':'true'})
      const sides={'-1':markEl('g',{class:'cb-mark-wa'}),1:markEl('g',{class:'cb-mark-wa'})}
      const letters=[...MARK_LEFT.map((d,k)=>({d,i:MARK_LEFT.length-k,s:-1})),...MARK_RIGHT.map((d,k)=>({d,i:k+1,s:1}))].map(p=>{
        // .glint is the letter again in lamp gold, shown only where act 1's light falls (the beam mask).
        const glint=markEl('path',{class:'cb-mark-glint',d:p.d,mask:'url(#'+id('beam')+')'})
        const hand=markEl('g',{class:'cb-mark-l'},markEl('path',{d:p.d}),glint),a=markEl('g',{class:'cb-mark-la'},hand)
        sides[p.s].append(a)
        return {act:a,hand,glint,i:p.i,s:p.s,d:p.d}
      })
      word.append(sides[-1],sides[1])
      const bodyLit=markEl('path',{class:'cb-mark-lit',d:MARK_BODY,'fill-rule':'evenodd'})
      const body=markEl('g',{class:'cb-mark-body'},markEl('path',{d:MARK_BODY,'fill-rule':'evenodd'}),bodyLit)
      const barLit=markEl('path',{class:'cb-mark-lit',d:MARK_BAR})
      const bar=markEl('g',{class:'cb-mark-bar'},markEl('path',{d:MARK_BAR}),barLit)
      const bodyAct=markEl('g',{class:'cb-mark-ba'},body),barAct=markEl('g',{class:'cb-mark-bara'},bar)
      const board=markEl('svg',{class:'cb-mark-board',viewBox:'0 0 24 24',fill:'currentColor','aria-hidden':'true'},
        bodyAct,markEl('g',{transform:'rotate(-13 1.5 10)'},barAct))
      const over=markEl('svg',{class:'cb-mark-over',viewBox:'0 0 24 24',fill:'none','aria-hidden':'true'})
      const b3=markDiv('cb-mark-b3',board),wrap=markDiv('cb-mark-boardwrap',b3,over)
      art.append(word,wrap)
      const S={k:0,t:0,L:null,anims:[],rate:1,hover:false,quiet:false}
      // An act's animations are made paused; draw() sets their currentTime, so `delay` places them on the act's timeline.
      const play=(node,frames,opt)=>{const a=node.animate(frames,{fill:'both',...opt});a.pause();return a}
      const st={root,art,word,sides,letters,body,bodyLit,bar,barLit,bodyAct,barAct,board,over,b3,wrap,cap,line,caret,
        id,play,calm:reduce.matches,dark:false,ink:'',theme:[],resize:[]}
      // The host's theme, read from the colour the mark is drawn in; acts that hold colours re-read on a change.
      function readTheme(){
        const ink=getComputedStyle(root).color
        if(ink===st.ink)return
        const [r,g,b]=markRGBA(ink)
        st.ink=ink;st.dark=.2126*r+.7152*g+.0722*b>128
        for(const f of st.theme)f(st)
      }
      readTheme()
      for(const a of MARK_ACTS)a?.setup?.(st)

      // ------------------------------------------------ the line
      // A sentence is laid out once, every character in its box but hidden until typed, so the start is measured and
      // centred up front and the line never sways. Typing is uneven like a hand; deleting is a held key, back to front.
      const plans=[]
      function plan(n){
        if(plans[n])return plans[n]
        const a=MARK_ACTS[n],text=t(a.text),r=markRng(n*7919+3),at=a.glyph?[0]:[],pause=typeof a.pause==='function'?a.pause(text):a.pause
        let ms=a.lead??200
        ;[...text].forEach((ch,k)=>{
          ms+=pause?.[k]||0
          at.push(Math.round(ms));ms+=MARK_TYPE*(.5+r())+(r()<.1?60:0)+(/[，、,]/.test(ch)?150:0)
        })
        const N=at.length,typed=at[N-1],out=typed+(a.hold??2200),gone=out+(N-1)*MARK_DEL
        return plans[n]={N,at,typed,out,gone,dur:gone+(a.gap??340)}
      }
      function center(L){
        const ls=parseFloat(getComputedStyle(cap).letterSpacing)||0
        const left=Math.round(cap.clientWidth-line.offsetWidth+ls)/2
        line.style.left=left+'px'
        L.xs=[left-.5,...L.items.map(s=>left+s.offsetLeft+s.offsetWidth-ls*.6)]
      }
      function lay(n){
        const a=MARK_ACTS[n]
        line.textContent=''
        const items=[...t(a.text)].map(ch=>{const s=document.createElement('span');s.textContent=ch;return s})
        if(a.glyph)items.unshift(a.glyph(st))
        line.append(...items)
        const L={...plan(n),items,n:-1}
        center(L)
        return L
      }
      const shown=(L,ms)=>{
        if(ms<L.out){let n=0;while(n<L.N&&L.at[n]<=ms)n++;return n}
        return Math.max(0,L.N-1-Math.floor((ms-L.out)/MARK_DEL))
      }
      // Solid while keys move; after a sentence it blinks twice and leaves, so the rest is quiet; it comes back to delete.
      const caretAlpha=(L,ms)=>{
        if(ms<0||ms>L.gone+40)return 0
        if(ms<=L.typed+80||ms>=L.out-420)return 1
        const k=ms-L.typed
        return k<1590&&Math.floor(k/530)%2===0?1:0
      }

      // ------------------------------------------------ the clock
      let only=null,frozen=null
      try{const f=localStorage.getItem('cb-mark-freeze')?.match(/^(\d+)(?::(\d+))?$/);if(f&&MARK_ACTS[+f[1]]){only=+f[1];frozen=f[2]!=null?+f[2]:null}}catch{}
      const order=()=>only!=null?[only]:MARK_ROTATION.filter(n=>MARK_ACTS[n])
      function enter(n){
        for(const a of S.anims)a.cancel()
        readTheme()
        S.k=n;S.t=0;S.rate=1;S.L=lay(n);root.dataset.act=n
        S.anims=st.calm||!MARK_ACTS[n].build?[]:MARK_ACTS[n].build(st,S.L).flat()
      }
      function step(dt){
        if(frozen!=null)return
        // Under the pointer the act plays out its show and holds before the line is deleted; while he types, act 0
        // holds once it is typed. The change to the next act below must always be reachable.
        const resting=S.quiet&&S.k===0
        if((S.hover||resting)&&S.t<=S.L.out-460){
          const stop=resting?Math.min(S.L.typed+1700,S.L.out-460):S.L.out-460
          if(S.t<stop)S.t=Math.min(S.t+dt*S.rate,stop)
          return
        }
        S.t+=dt*S.rate
        while(S.t>=S.L.dur){
          const spill=S.t-S.L.dur,seq=order()
          enter(S.quiet?0:seq[(seq.indexOf(S.k)+1)%seq.length])
          S.t=spill
        }
      }
      function draw(){
        const L=S.L,ms=S.t,A=MARK_ACTS[S.k]
        for(const a of S.anims)a.currentTime=Math.max(0,ms)
        // Acts drawn on a canvas paint themselves from the act's time; any other act leaves the canvas clear.
        if(!st.calm&&A.paint)A.paint(st,ms,L)
        else if(st.dust&&+st.dust.style.opacity)st.dust.style.opacity=0
        if(st.calm){
          line.style.opacity=Math.max(0,Math.min(1,ms/260,(L.out+260-ms)/260))
          if(L.n!==L.N){for(const s of L.items)s.classList.remove('cb-mark-off');L.n=L.N}
        }else{
          const n=shown(L,ms)
          if(n!==L.n){L.items.forEach((s,k)=>s.classList.toggle('cb-mark-off',k>=n));L.n=n}
          caret.style.transform=`translateX(${L.xs[n]}px)`
          caret.style.opacity=caretAlpha(L,ms)*.75
        }
      }
      let last=0,raf=0,live=true
      // Real time, frame rate or not (a slow or throttled page still keeps time); only a long stall is not made up.
      function tick(now){step(last?Math.min(250,now-last):0);last=now;draw();raf=requestAnimationFrame(tick)}
      on(document,'visibilitychange',()=>{last=0})

      // ------------------------------------------------ the hand
      // Hover: the act plays to the end of its show and holds there, the stick lifts, the word draws breath. Press:
      // answered on the first frame, the stick shuts, the board squashes, the word draws in. Every move starts from
      // where things are now (the computed transform), so a press out of a hover, or a click while letters are still
      // in the air, never jumps. Release claps in turns: the stick springs back at once, then the sound reaches the
      // letters, nearest first, and each hops once, its way home folded into the hop.
      let pressed=false
      const parts=[...letters.map(l=>({node:l.hand,l})),{node:bar},{node:body}]
      const target=(p,state)=>{
        if(p.l)return `translateX(${state==='hover'?p.l.s*p.l.i*12:state==='press'?-p.l.s*(8+3.5*p.l.i):0}px)`
        if(p.node===bar)return `rotate(${state==='hover'?-13:state==='press'?13:0}deg)`
        return state==='press'?'scale(1.03,.93)':'scale(1,1)'
      }
      const current=node=>{const m=getComputedStyle(node).transform;return m==='none'?'matrix(1,0,0,1,0,0)':m}
      const shiftOf=m=>+(m.match(/matrix\(([^)]+)\)/)?.[1].split(',')[4]||0)
      function handTo(state,quick){
        for(const p of parts){
          const from=current(p.node),to=target(p,state)
          p.node.getAnimations().forEach(a=>a.cancel())
          if(st.calm){p.node.animate([{opacity:state==='press'?.48:state==='hover'?.75:1}],{duration:100,fill:'forwards'});continue}
          const press=state==='press',d=quick?0:press?(p.l?110:50):p.l?220:170
          const a=p.node.animate([{transform:from},{transform:to}],{duration:d,delay:!quick&&p.l&&!press?(p.l.i-1)*10:0,
            easing:press?'cubic-bezier(.25,.8,.3,1)':MARK_OUT,fill:'forwards'})
          // A new animation paints its first frame at its start; a press is put one frame in, so the frame after the
          // press already shows the stick closing.
          if(press&&d)a.currentTime=16
        }
      }
      function clapHand(){
        const rest=S.hover?'hover':'rest'
        for(const p of parts){
          const from=current(p.node),to=target(p,rest)
          p.node.getAnimations().forEach(a=>a.cancel())
          if(st.calm){p.node.animate([{opacity:.48},{opacity:1}],{duration:140,fill:'forwards'});continue}
          if(!p.l){p.node.animate([{transform:from},{transform:to}],{duration:p.node===bar?300:240,easing:MARK_SPRING,fill:'forwards'});continue}
          const {i}=p.l,a=Math.max(.4,1-.09*(i-1)),wait=70+(i-1)*26,dur=wait+330
          const mid=(shiftOf(from)+shiftOf(to.replace(/translateX\(([-\d.]+)px\)/,'matrix(1,0,0,1,$1,0)')))/2
          p.node.animate([{transform:from,offset:0},{transform:from,offset:wait/dur,easing:'cubic-bezier(.2,.9,.3,1)'},
            {transform:`translate(${mid}px,${-115*a}px)`,offset:(wait+120)/dur,easing:MARK_SPRING},{transform:to}],{duration:dur,fill:'forwards'})
        }
      }
      on(btn,'pointerenter',()=>{S.hover=true;if(!pressed)handTo('hover')})
      on(btn,'pointerleave',()=>{S.hover=false;if(!pressed)handTo('rest')})
      on(btn,'pointerdown',e=>{if(e.button===0){pressed=true;handTo('press')}})
      on(window,'pointerup',e=>{if(pressed&&!btn.contains(e.target)){pressed=false;handTo(S.hover?'hover':'rest')}})
      on(btn,'keydown',e=>{if((e.key===' '||e.key==='Enter')&&!e.repeat)handTo('press')})
      // A click claps, hurries the act out (its show is cut at its exit, under the clap) and puts the caret in the input.
      on(btn,'click',()=>{pressed=false;clapHand();if(S.L&&S.t<S.L.out)S.t=S.L.out;S.rate=2;act()})
      // It stands over the one box a new film has: the start box in the middle (34-start.js), or the director's input.
      // While he types in that box the stage steps aside: the act is hurried out and the mark rests at
      // act 0 until the input is empty and has been left for 3 seconds. The input is the host's, found through the
      // column (.cb-chat, or .cb-launch in the middle); without one the show just runs. The host's editor writes its own text (no input event),
      // so the field it focuses is also watched for changes; a chip in it counts as something said.
      const chat=root.closest('.cb-chat,.cb-launch')
      const field=n=>n?.closest?.('textarea,[contenteditable]:not([contenteditable="false"])')
      const said=f=>!!(f&&((f.tagName==='TEXTAREA'?f.value:f.textContent).trim()||f.querySelector?.('[data-composer-chip]')))
      let wake=0,watched=null
      function hush(){if(S.quiet)return;S.quiet=true;if(S.L&&S.k!==0){if(S.t<S.L.out)S.t=S.L.out;S.rate=2}}
      function maybeWake(f,leaving){clearTimeout(wake);if(!said(f)&&(leaving||!f.contains(document.activeElement)))wake=setTimeout(()=>{S.quiet=false},3000)}
      const mo=new MutationObserver(()=>{if(watched)said(watched)?hush():maybeWake(watched)})
      const watch=f=>{if(!f||f===watched)return;watched=f;mo.disconnect();mo.observe(f,{childList:true,characterData:true,subtree:true})}
      offs.push(()=>mo.disconnect())
      if(chat){
        const theirs=e=>{const f=field(e.target);return f&&!root.contains(f)?f:null}
        on(chat,'input',e=>{const f=theirs(e);if(f)said(f)?hush():maybeWake(f)})
        on(chat,'compositionstart',e=>{if(theirs(e))hush()})
        on(chat,'focusin',e=>{const f=theirs(e);if(f){clearTimeout(wake);watch(f)}})
        on(chat,'focusout',e=>{const f=theirs(e);if(f)maybeWake(f,true)})
        watch(field(chat.querySelector('textarea,[contenteditable]:not([contenteditable="false"])')))
        if(said(watched))S.quiet=true
      }
      on(reduce,'change',()=>{
        st.calm=reduce.matches;line.style.opacity='';caret.style.opacity=0
        for(const p of parts)p.node.getAnimations().forEach(a=>a.cancel())
        const ms=S.t;enter(S.k);S.t=ms;draw()
      })
      const ro=new ResizeObserver(()=>{if(!S.L)return;center(S.L);S.L.n=-1;for(const f of st.resize)f(st);draw()})
      ro.observe(root)
      // The loop opens on the still mark (act 0 typed, caret gone) and comes back to it.
      document.fonts.ready.then(()=>{
        if(!live)return
        enter(order()[0])
        if(S.k===0)S.t=S.L.typed+1700
        if(frozen!=null){S.t=frozen;draw()}else raf=requestAnimationFrame(tick)
      })
      return ()=>{
        live=false;cancelAnimationFrame(raf);clearTimeout(wake);ro.disconnect()
        for(const off of offs)off()
        for(const a of root.getAnimations({subtree:true}))a.cancel()
        art.textContent='';line.textContent=''
      }
    }
    // The name as a button over the line: a press claps the board, a click also moves on to the next act and puts the
    // caret in the director's input (`act`).
    function Wordmark({act}){
      const ref=useRef(),said=useRef(act)
      said.current=act
      useEffect(()=>markStage(ref.current,()=>said.current?.()),[])
      return h('div',{ref,className:'cb-mark-stage'},
        h('button',{type:'button',className:'cb-mark-btn','aria-label':'Clapperboard'},h('div',{className:'cb-mark-art'})),
        h('div',{className:'cb-mark-cap','aria-hidden':true},h('span',{className:'cb-mark-line'}),h('i',{className:'cb-mark-caret'})))
    }
    STYLES.push(`
 .cb-welcome{display:grid;place-items:center;align-content:center;min-height:132px;padding:24px 16px 28px}
 .cb-mark-stage{--cb-mark-ink:var(--dsw-alias-label-primary);--cb-mark-sub:var(--dsw-alias-label-secondary,color-mix(in oklab,currentColor 62%,transparent));
  --cb-mark-lamp:light-dark(#FFB71B,#F6BD4C);--cb-mark-pen:#FF4F3A;
  position:relative;width:100%;text-align:center;color:var(--cb-mark-ink)}
 .cb-mark-btn{display:grid;place-items:center;width:min(271px,100%);height:48px;padding:0;margin:auto;color:inherit;
  background:none;border:0;border-radius:4px;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
 .cb-mark-btn:hover,.cb-mark-btn:active{background:none}
 .cb-mark-btn:focus-visible{outline:2px solid currentColor;outline-offset:4px}
 .cb-mark-art{position:relative;width:100%;aspect-ratio:8468/1200}
 .cb-mark-art svg{position:absolute;display:block;overflow:visible}
 .cb-mark-word{inset:0;width:100%;height:100%}
 .cb-mark-boardwrap{position:absolute;left:50.2716%;top:10%;width:11.3368%;height:80%;perspective:120px}
 .cb-mark-boardwrap>*{position:absolute;inset:0;width:100%;height:100%}
 .cb-mark-b3{transform-style:preserve-3d}
 .cb-mark-b3>svg{inset:0;width:100%;height:100%}
 .cb-mark-word :is(.cb-mark-wa,.cb-mark-la,.cb-mark-l),.cb-mark-board :is(.cb-mark-ba,.cb-mark-body,.cb-mark-bara,.cb-mark-bar){transform-box:fill-box}
 .cb-mark-stage .cb-mark-wa{transform-origin:50% 50%}
 .cb-mark-stage :is(.cb-mark-la,.cb-mark-l,.cb-mark-ba,.cb-mark-body){transform-origin:50% 100%}
 .cb-mark-stage :is(.cb-mark-bara,.cb-mark-bar){transform-origin:0 100%}
 .cb-mark-stage :is(.cb-mark-lit,.cb-mark-glint){fill:var(--cb-mark-lamp);opacity:0}
 .cb-mark-cap{position:relative;height:20px;margin-top:4px;font-size:14px;line-height:20px;letter-spacing:.12em;color:var(--cb-mark-sub);white-space:nowrap}
 .cb-mark-line{position:absolute;top:0;left:0}
 /* Every letter has a box of its own; a space alone in one would fold to nothing. */
 .cb-mark-line>*{display:inline-block;vertical-align:top;white-space:pre}
 .cb-mark-line>.cb-mark-off{visibility:hidden}
 .cb-mark-caret{position:absolute;left:0;top:3px;width:1.5px;height:14px;border-radius:1px;background:var(--cb-mark-ink);opacity:0}
`)
    // ------------------------------------------------------------------ the mark's acts
    // The acts of the little stage in 05-mark.js, as signed off (dev/mock/mark/show.js; values are the mock's). An act
    // makes its layers once in setup(st), inside the mark, and returns paused animations from build(st, L).

    // ---------------------------------------------- act 1 · the lamp
    // The director's lamp comes on at the head of the line (with a filament's stutter); then a warm light sweeps the
    // name from C to D: a soft slanted band, brightest at its core, with a faint pool in the air around it. It slows a
    // little over the board. Each letter it crosses turns gold and lifts a hair as the core passes; the stick is lit and
    // keeps the glow a beat after the light has moved on, then cools.
    // Where the light is: ease in from the left, slow over the board, ease out past D. F is the share of the way covered.
    const MARK_SWEEP=(()=>{
      const S={t0:780,len:1750,x0:-1500,x1:10000,F:[0]}
      for(let k=1;k<=48;k++){
        const u=(k-.5)/48
        S.F.push(S.F[k-1]+Math.sin(Math.PI*u)**2*(1-.62*Math.exp(-(((u-.53)/.1)**2))))
      }
      S.F=S.F.map(v=>v/S.F[48])
      return S
    })()
    function markSweepTime(x){
      const {t0,len,x0,x1,F}=MARK_SWEEP,v=(x-x0)/(x1-x0)
      let k=0
      while(k<47&&F[k+1]<v)k++
      return t0+len*(k+(v-F[k])/(F[k+1]-F[k]))/48
    }
    MARK_ACTS[1]={text:'有个好点子捂不住了？',lead:640,hold:2300,
      // The product's bulb (00-head.js), in the line's own grey until it lights.
      glyph(){
        const s=document.createElement('span'),halo=document.createElement('i')
        s.className='cb-mark-bulb';halo.className='cb-mark-halo'
        s.append(halo,markEl('svg',{viewBox:'-4 -4 32 32',width:18,height:18,fill:'none',stroke:'currentColor','stroke-width':1.8,
          'stroke-linecap':'round','stroke-linejoin':'round'},markEl('path',{class:'cb-mark-rays',d:bulb.rays}),markEl('path',{d:bulb.glass}),
        markEl('path',{d:bulb.base}),markEl('g',{class:'cb-mark-on'},markEl('path',{d:bulb.glass}),markEl('path',{d:bulb.shine}))))
        return s
      },
      // What lights the letters (the beam mask) has a long trailing side, so a letter keeps a little glow after the
      // core has passed; what you see in the air (the pool) is symmetric: a hot core, soft wide edges, leaning 18
      // degrees, a little wider than a letter, faint beyond the letters but one continuous shaft.
      setup(st){
        const stopAt=([o,a])=>markEl('stop',{offset:o,style:`stop-color:#fff;stop-opacity:${a}`})
        st.beamRect=markEl('rect',{class:'cb-mark-beamrect',x:-1500,y:-900,width:2000,height:3000,fill:`url(#${st.id('beamFall')})`})
        st.pool=markEl('ellipse',{class:'cb-mark-pool',cx:0,cy:600,rx:760,ry:1500,fill:`url(#${st.id('poolFall')})`})
        const pool=[[0,1],[.2,.75],[.45,.32],[.75,.08],[1,0]].map(([o,a])=>Object.assign(markEl('stop',{offset:o}),{a}))
        // The band is a touch stronger on a dark ground; re-read when the host's theme changes.
        const tint=()=>{for(const s of pool)s.setAttribute('style',`stop-color:var(--cb-mark-lamp);stop-opacity:${(s.a*(st.dark?.36:.3)).toFixed(3)}`)}
        tint();st.theme.push(tint)
        st.word.prepend(markEl('defs',{},
          markEl('linearGradient',{id:st.id('beamFall')},...[[0,0],[.3,.1],[.55,.32],[.7,.78],[.76,1],[.83,.7],[.92,.15],[1,0]].map(stopAt)),
          markEl('radialGradient',{id:st.id('poolFall')},...pool),
          markEl('mask',{id:st.id('beam'),maskUnits:'userSpaceOnUse',x:-3000,y:-1500,width:15000,height:4200},st.beamRect)),st.pool)
        // The same band over the board, in the board's own units (40 word units to one), so the body is swept too.
        st.beamRectB=markEl('rect',{class:'cb-mark-beamrect',x:-37.5,y:-30,width:50,height:84,fill:`url(#${st.id('beamFall')})`})
        st.board.prepend(markEl('defs',{},markEl('mask',{id:st.id('beamB'),maskUnits:'userSpaceOnUse',x:-60,y:-40,width:144,height:104},st.beamRectB)))
        st.bodyLit.setAttribute('mask',`url(#${st.id('beamB')})`)
      },
      build(st,L){
        const {play,letters}=st,lamp=L.items[0],$l=s=>lamp.querySelector(s),off=L.out-40,made=[]
        made.push(play($l('svg'),[{opacity:0,transform:'scale(.4)'},{opacity:1,transform:'none'}],{duration:260,easing:MARK_SPRING}))
        made.push(play($l('.cb-mark-on'),[{opacity:0},{opacity:.85,offset:.2},{opacity:.15,offset:.36},{opacity:1,offset:.6},
          {opacity:.6,offset:.78},{opacity:1}],{delay:240,duration:360}))
        made.push(play($l('.cb-mark-rays'),[{opacity:0,transform:'scale(.55)'},{opacity:1,transform:'none'}],{delay:500,duration:320,easing:MARK_SPRING}))
        made.push(play($l('.cb-mark-halo'),[{opacity:0},{opacity:1,offset:.45},{opacity:.75}],{delay:460,duration:800}))
        for(const s of ['.cb-mark-on','.cb-mark-rays','.cb-mark-halo'])made.push(play($l(s),[{},{opacity:0}],{delay:off,duration:180,fill:'forwards'}))
        const {t0,len,x0,x1,F}=MARK_SWEEP
        const xs=F.map(v=>x0+(x1-x0)*v),ramp=(a,b,x)=>Math.max(0,Math.min(1,(x-a)/(b-a)))
        made.push(play(st.beamRect,xs.map(x=>({transform:`translateX(${x}px) skewX(-18deg)`})),{delay:t0,duration:len}))
        made.push(play(st.beamRectB,xs.map(x=>({transform:`translateX(${(x-4257)/40}px) skewX(-18deg)`})),{delay:t0,duration:len}))
        // The pool of light in the air only shows over the name, never as a smudge beside it.
        made.push(play(st.pool,xs.map(x=>({transform:`translateX(${x}px) skewX(-18deg)`,opacity:ramp(-1000,300,x)*(1-ramp(8100,9400,x))})),{delay:t0,duration:len}))
        for(const l of letters){
          if(!l.w){const b=l.hand.getBBox();l.x=b.x;l.w=b.width}
          made.push(play(l.glint,[{opacity:1},{opacity:1}],{duration:L.dur}))
          made.push(play(l.act,[{transform:'none',easing:MARK_OUT},{transform:'translateY(-42px)',offset:.3,easing:'cubic-bezier(.45,0,.3,1)'},
            {transform:'none'}],{delay:markSweepTime(l.x+l.w/2)-120,duration:480}))
        }
        const tb=markSweepTime(4737)
        made.push(play(st.bodyLit,[{opacity:1},{opacity:1}],{duration:L.dur}))
        made.push(play(st.barLit,[{opacity:0},{opacity:1,offset:.12},{opacity:1,offset:.38},{opacity:0}],{delay:tb-200,duration:1700}))
        return made
      }}
    STYLES.push(`
 .cb-mark-stage :is(.cb-mark-beamrect,.cb-mark-pool){transform-box:fill-box;transform-origin:50% 50%}
 .cb-mark-pool{opacity:0}
 .cb-mark-bulb{position:relative;width:17px;height:20px;margin-right:4px;color:var(--cb-mark-sub)}
 .cb-mark-bulb svg{position:absolute;left:-1px;top:1px;overflow:visible}
 .cb-mark-halo{position:absolute;left:-11px;top:-11px;width:38px;height:38px;border-radius:50%;opacity:0;
  background:radial-gradient(closest-side,color-mix(in srgb,var(--cb-mark-lamp) 42%,transparent),color-mix(in srgb,var(--cb-mark-lamp) 12%,transparent) 55%,transparent)}
 .cb-mark-bulb :is(.cb-mark-on,.cb-mark-rays){stroke:var(--cb-mark-lamp);opacity:0}
 .cb-mark-on path:first-child{fill:var(--cb-mark-lamp);fill-opacity:.25}
 .cb-mark-rays{transform-origin:12px 9px}
`)

    // ---------------------------------------------- act 2 · the red circle
    // A red marker rings the word BOARD the way a hand does: one flat loop, not quite round, counter-clockwise from the
    // top right, wobbling, spiralling out a little so it overshoots its start, and lifting off with a small flick; the
    // nib leads the line. It stays a moment and fades as the line is deleted. Its own layer is measured in pixels of
    // the mark at full size (271 x 38.4); the loop clears the board on the left and the line below.
    const MARK_RING=(()=>{
      const pts=[],cx=222.2,cy=19.4,rx=54.9,ry=18.4,tilt=-.04,a0=-1.2,turn=Math.PI*2+.55
      for(let k=0;k<=96;k++){
        const u=k/96,a=a0-turn*u
        const wob=1+.035*Math.sin(3*a+1.3)+.02*Math.sin(5*a-.4)+.05*u*u
        const x=rx*wob*Math.cos(a),y=ry*wob*Math.sin(a)
        pts.push([cx+x*Math.cos(tilt)-y*Math.sin(tilt),cy+x*Math.sin(tilt)+y*Math.cos(tilt)])
      }
      const [px,py]=pts[95],[qx,qy]=pts[96]
      pts.push([qx+(qx-px)*1.6+.8,qy+(qy-py)*1.6-1.3],[qx+(qx-px)*2.6+2,qy+(qy-py)*2.6-2.2])
      const len=[0]
      for(let k=1;k<pts.length;k++)len.push(len[k-1]+Math.hypot(pts[k][0]-pts[k-1][0],pts[k][1]-pts[k-1][1]))
      return {pts,at:len.map(v=>v/len.at(-1)),d:'M'+pts.map(p=>p.map(v=>v.toFixed(2)).join(' ')).join('L')}
    })()
    MARK_ACTS[2]={text:'你想改哪里？',lead:220,hold:2300,
      setup(st){
        st.ring=markEl('path',{class:'cb-mark-ring',d:MARK_RING.d,pathLength:1,'stroke-dasharray':'1 1'})
        st.nib=markEl('circle',{class:'cb-mark-nib',r:1.5})
        st.art.append(markEl('svg',{class:'cb-mark-inkpad',viewBox:'0 0 271 38.4','aria-hidden':'true'},st.ring,st.nib))
      },
      build(st,L){
        const {play}=st,t0=L.typed-60,draw=860,pen='cubic-bezier(.42,.05,.38,1)',fade={delay:L.out-20,duration:L.gone-L.out+260,fill:'forwards'}
        return [
          play(st.ring,[{opacity:1},{opacity:1}],{duration:1}),
          play(st.ring,[{strokeDashoffset:'1px'},{strokeDashoffset:'0px'}],{delay:t0,duration:draw,easing:pen}),
          play(st.nib,MARK_RING.pts.map((p,k)=>({transform:`translate(${p[0]}px,${p[1]}px)`,offset:MARK_RING.at[k]})),{delay:t0,duration:draw,easing:pen}),
          play(st.nib,[{opacity:0},{opacity:1,offset:.04},{opacity:1,offset:.9},{opacity:0}],{delay:t0,duration:draw+60}),
          play(st.ring,[{opacity:1},{opacity:0}],fade),
        ]
      }}

    // ---------------------------------------------- act 3 · the white model (signed off as perfect: leave it be)
    // The whole name becomes a row of white models: the mark drawn again as 12 stacked layers, each a step further back
    // (an extrusion): the front layer in the model's face colour with every edge in ink, the layers behind in a wall
    // grey that darkens with depth, the last one edged again. The camera swings round the row in real perspective,
    // overshoots, holds long enough to see the depth, and swings back; 角度 in the line leans with it. The layers are
    // only shown during this act (data-act on the stage).
    MARK_ACTS[3]={text:'这个镜头换个角度？',lead:200,hold:2500,
      setup(st){
        const slab=cls=>markEl('svg',{class:cls,viewBox:'0 0 8468 1200','aria-hidden':'true'},
          ...[...MARK_LEFT,...MARK_RIGHT].map(d=>markEl('path',{d})),
          markEl('g',{transform:MARK_PLACE},markEl('path',{d:MARK_BODY,'fill-rule':'evenodd'}),markEl('g',{transform:'rotate(-13 1.5 10)'},markEl('path',{d:MARK_BAR}))))
        const DEPTH=12
        st.rig=markDiv('cb-mark-rig');st.cam=markDiv('cb-mark-cam',st.rig)
        for(let k=DEPTH-1;k>=0;k--){
          const layer=slab('cb-mark-slab'+(k===0?' cb-mark-face':k===DEPTH-1?' cb-mark-rear':''))
          layer.style.transform=`translateZ(${(-k*.95).toFixed(2)}px)`
          layer.style.setProperty('--k',(k/(DEPTH-1)*100).toFixed(1)+'%')
          st.rig.append(layer)
        }
        st.art.append(st.cam)
      },
      build(st,L){
        const {play}=st,t0=L.typed-160,turn=t0+300,home=L.out-700,span=L.out+40-t0
        const swap=[{opacity:0,easing:'ease-out'},{opacity:1,offset:260/span},{opacity:1,offset:(home+560-t0)/span},{opacity:0}]
        const made=[play(st.cam,swap,{delay:t0,duration:span})]
        for(const n of [st.word,st.wrap])made.push(play(n,swap.map(f=>({...f,opacity:1-f.opacity})),{delay:t0,duration:span}))
        made.push(play(st.rig,[
          {transform:'rotateY(0deg) rotateX(0deg)',easing:'cubic-bezier(.5,0,.2,1)'},
          {transform:'rotateY(-36deg) rotateX(-20deg)',offset:.3,easing:'cubic-bezier(.4,0,.4,1)'},
          {transform:'rotateY(-29deg) rotateX(-16deg)',offset:.42},
          {transform:'rotateY(-29deg) rotateX(-16deg)',offset:.72,easing:'cubic-bezier(.6,0,.3,1)'},
          {transform:'rotateY(0deg) rotateX(0deg)'}],{delay:turn,duration:home+540-turn}))
        // The word that leans is 角度 in whatever language the line is in.
        const said=L.items.map(s=>s.textContent).join(''),lean=t('角度'),at=said.indexOf(lean)
        for(const s of at<0?[]:L.items.slice(at,at+[...lean].length)){
          made.push(play(s,[{transform:'none',easing:MARK_SPRING},{transform:'skewX(-15deg) rotate(-5deg) translateY(-1px)',offset:.12},
            {transform:'skewX(-15deg) rotate(-5deg) translateY(-1px)',offset:.8,easing:MARK_OUT},{transform:'none'}],{delay:turn+60,duration:home+380-turn}))
        }
        return made
      }}
    STYLES.push(`
 .cb-mark-art svg.cb-mark-inkpad{inset:0;width:100%;height:100%;pointer-events:none}
 .cb-mark-ring{stroke:var(--cb-mark-pen);stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;fill:none;opacity:0;stroke-dashoffset:1px}
 .cb-mark-nib{fill:var(--cb-mark-pen);opacity:0}
 .cb-mark-stage{--cb-mark-front:light-dark(#FBFBFC,#A3A3A9);--cb-mark-top:light-dark(#DADADF,#6C6C73);--cb-mark-side:light-dark(#A9A9B1,#3C3C41)}
 .cb-mark-cam{position:absolute;inset:0;perspective:560px;opacity:0;pointer-events:none}
 .cb-mark-stage:not([data-act="3"]) .cb-mark-cam{display:none}
 .cb-mark-rig{position:absolute;inset:0;transform-style:preserve-3d}
 .cb-mark-art .cb-mark-rig svg{inset:0;width:100%;height:100%}
 .cb-mark-slab path{--wall:color-mix(in oklab,var(--cb-mark-side) var(--k),var(--cb-mark-top));fill:var(--wall);stroke:var(--wall);
  stroke-width:1px;vector-effect:non-scaling-stroke;stroke-linejoin:round}
 .cb-mark-slab.cb-mark-face path{fill:var(--cb-mark-front);stroke:var(--cb-mark-ink);stroke-width:1.15px}
 .cb-mark-slab.cb-mark-rear path{stroke:var(--cb-mark-ink);stroke-opacity:.5}
`)

    // ---------------------------------------------- act 4 · the order
    // CLAPPER and BOARD are picked up and change places round the board: one comes forward and passes over it (a touch
    // larger), the other goes back and passes under it (smaller, fainter), and both are set down with a little give; the
    // board steps aside so the name stays centred. Before the line is deleted they change back, the other one in front.
    // Lengths are word units (31.25 to a pixel); BOARD+board+CLAPPER fills the same 0..8468 as before.
    function markHop(st,node,from,to,front,delay,dur,fill){
      // Lanes far enough apart that the two words never overlap in the air: they are lifted into their lanes before
      // they start to cross (16% in, already 70% of the way up) and only come down once clear of each other.
      const mid=(from+to)/2,y=front?-780:210,s=front?1.04:.78,o=front?1:.36
      const near=k=>`translate(${from+(to-from)*k}px,${y*.7}px) scale(${1+(s-1)*.6})`
      return st.play(node,[
        {transform:`translate(${from}px,0px) scale(1)`,opacity:1,easing:'cubic-bezier(.3,0,.3,1)'},
        {transform:near(0),opacity:1+(o-1)*.6,offset:.16},
        {transform:`translate(${mid}px,${y}px) scale(${s})`,opacity:o,offset:.5},
        {transform:near(1),opacity:1+(o-1)*.6,offset:.84,easing:MARK_SPRING},
        {transform:`translate(${to}px,0px) scale(1)`,opacity:1}],{delay,duration:dur,fill})
    }
    MARK_ACTS[4]={text:'这两镜换个顺序？',lead:200,hold:2300,
      build(st,L){
        // The board steps back (smaller) while the words are in the air but stays solid: the word in the near lane
        // passes over it, the faded one in the far lane passes behind it, so the crossing reads as depth.
        const {play,sides,wrap}=st,go=L.typed+80,back=L.out-420,dur=820,slide={duration:dur,easing:'cubic-bezier(.45,0,.2,1)'}
        const away=(a,b)=>[{transform:`translateX(${a}%) scale(1)`,opacity:1},{transform:`translateX(${(a+b)/2}%) scale(.58)`,opacity:1,offset:.5},
          {transform:`translateX(${b}%) scale(1)`,opacity:1}]
        return [
          markHop(st,sides[-1],0,4331,true,go,dur,'both'),markHop(st,sides[1],0,-5337,false,go,dur,'both'),
          markHop(st,sides[-1],4331,0,false,back,dur,'forwards'),markHop(st,sides[1],-5337,0,true,back,dur,'forwards'),
          play(wrap,away(0,-104.8),{...slide,delay:go,fill:'both'}),
          play(wrap,away(-104.8,0),{...slide,delay:back,fill:'forwards'}),
        ]
      }}

    // ---------------------------------------------- act 7 · from pixels, and the clap
    // The whole mark breaks into pixels: sampled once into some 700 squares of unequal size, drawn on a canvas over the
    // mark. They come loose from the board outward, C and D last; most only shake loose and hang near home, some fly
    // far, a breeze carries the cloud a little right and up. While the line waits after 说一句， they drift; as 就开拍 is
    // typed they rush home, the last one in just as 拍 lands, the mark is solid again, the stick slams shut and the
    // clap's sound runs out through the word. Positions are a pure function of the act's time.
    const MARK_DX=40,MARK_DT=24,MARK_DB=6
    const markEaseOut=u=>1-(1-u)**3,markEaseInOut=u=>u<.5?4*u**3:1-(2-2*u)**3/2
    const markT7=L=>({t0:160,join:L.typed+50-85,clap:L.typed+50})
    function markDust(st){
      const {art,dust}=st,w=art.clientWidth,h=art.clientHeight,dpr=devicePixelRatio||1
      dust.width=Math.round((w+2*MARK_DX)*dpr);dust.height=Math.round((h+MARK_DT+MARK_DB)*dpr)
      Object.assign(dust.style,{left:-MARK_DX+'px',top:-MARK_DT+'px',width:w+2*MARK_DX+'px',height:h+MARK_DT+MARK_DB+'px'})
      const k=4,c=Object.assign(document.createElement('canvas'),{width:Math.ceil(w*k),height:Math.ceil(h*k)}),g=c.getContext('2d')
      g.scale(w/8468*k,w/8468*k)
      for(const d of [...MARK_LEFT,...MARK_RIGHT])g.fill(new Path2D(d))
      g.translate(4257,120);g.scale(40,40);g.fill(new Path2D(MARK_BODY),'evenodd')
      g.translate(1.5,10);g.rotate(-13*Math.PI/180);g.translate(-1.5,-10);g.fill(new Path2D(MARK_BAR))
      const data=g.getImageData(0,0,c.width,c.height).data,r=markRng(11),out=[],step=2.1,bx=4737/8468*w
      for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step){
        const px=x+(r()-.5)*.9,py=y+(r()-.5)*.9,ix=Math.round(px*k),iy=Math.round(py*k)
        if(ix<0||iy<0||ix>=c.width||iy>=c.height||data[(iy*c.width+ix)*4+3]<128)continue
        const ang=r()<.5?r()*Math.PI*2:Math.atan2(py-h*.6,px-bx)+(r()-.5)*1.6,dist=.8+26*r()**1.8
        out.push({x:px,y:py,z:1.2+r()*r()*2,dx:Math.cos(ang)*dist*1.3+3*r(),
          dy:Math.max(4-MARK_DT-py,Math.min(h+MARK_DB-3-py,Math.sin(ang)*dist*.55-3*r())),
          ex:.5+r()*2,ey:-r()*1.6,lag:Math.abs(px-bx)*2.1+r()*90,ret:380+r()*160,early:r()**1.4*200,a:.4+r()*.6})
      }
      st.dusted={dpr,out,ink:getComputedStyle(st.root).color}
    }
    MARK_ACTS[7]={text:'说一句，就开拍',lead:300,hold:2000,
      // The line stops after the comma (说一句，) for 1100ms; 就开拍 is typed as the pixels come home.
      pause:s=>({[s.search(/[，,]/)+1]:1100}),
      setup(st){
        st.dust=Object.assign(document.createElement('canvas'),{className:'cb-mark-dust'})
        st.art.append(st.dust)
        // A new width or a new theme samples again (the squares are in the mark's colour).
        const forget=()=>{st.dusted=null}
        st.resize.push(forget);st.theme.push(forget)
      },
      paint(st,t,L){
        // A hidden column (the narrow board's 板子 tab) has no width to sample; the resize that shows it samples again.
        if(!st.art.clientWidth||!st.art.clientHeight)return
        if(!st.dusted)markDust(st)
        const {out,dpr,ink}=st.dusted,dust=st.dust,g=dust.getContext('2d'),{t0,join}=markT7(L)
        g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,dust.width,dust.height)
        dust.style.opacity=t>=t0&&t<join?Math.min(1,(t-t0)/120):0
        if(t<t0||t>=join)return
        g.setTransform(dpr,0,0,dpr,MARK_DX*dpr,MARK_DT*dpr);g.fillStyle=ink
        for(const p of out){
          const go=t0+60+p.lag,far=go+560,home=join-p.early,leave=Math.max(far+60,home-p.ret)
          let x=0,y=0,a=1
          if(t>go&&t<home){
            if(t<far){const u=markEaseOut((t-go)/560);x=p.dx*u;y=p.dy*u;a=1+(p.a-1)*u}
            else if(t<leave){const u=(t-far)/Math.max(1,leave-far);x=p.dx+p.ex*u;y=p.dy+p.ey*u;a=p.a}
            else{const u=markEaseInOut((t-leave)/(home-leave));x=(p.dx+p.ex)*(1-u);y=(p.dy+p.ey)*(1-u);a=p.a+(1-p.a)*u}
          }
          g.globalAlpha=a
          g.fillRect(p.x+x-p.z/2,p.y+y-p.z/2,p.z,p.z)
        }
        g.globalAlpha=1
      },
      build(st,L){
        const {play,letters}=st,{t0,join,clap}=markT7(L),made=[]
        const vanish=[{opacity:1},{opacity:0,offset:120/(join-t0)},{opacity:0,offset:.999},{opacity:1}]
        made.push(play(st.word,vanish,{delay:t0,duration:join-t0}),play(st.wrap,vanish,{delay:t0,duration:join-t0}))
        // The slam: the stick shuts in 85ms, the board squashes at the hit, both spring back; then the sound reaches the letters.
        made.push(play(st.barAct,[{transform:'rotate(0deg)',easing:'cubic-bezier(.5,0,1,1)'},{transform:'rotate(13deg)',offset:85/405,easing:MARK_SPRING},
          {transform:'rotate(0deg)'}],{delay:join,duration:405}))
        made.push(play(st.bodyAct,[{transform:'scale(1.04,.9)',easing:MARK_SPRING},{transform:'scale(1,1)'}],{delay:clap,duration:300,fill:'forwards'}))
        for(const l of letters){
          const a=Math.max(.4,1-.09*(l.i-1)),w=40+(l.i-1)*26,dur=85+w+330,at=ms=>ms/dur
          made.push(play(l.act,[{transform:'none',easing:'cubic-bezier(.5,0,1,1)'},{transform:`translateX(${-l.s*(8+3*l.i)}px)`,offset:at(85)},
            {transform:`translateX(${-l.s*(8+3*l.i)}px)`,offset:at(85+w),easing:'cubic-bezier(.2,.9,.3,1)'},
            {transform:`translate(0px,${-120*a}px)`,offset:at(85+w+120),easing:MARK_SPRING},{transform:'none'}],{delay:join,duration:dur}))
        }
        return made
      }}
    STYLES.push(`
 .cb-mark-dust{position:absolute;pointer-events:none;opacity:0}
`)
    // 轮询回来的答案和上一轮逐字段一样，就不 setState、不重画。任何一个字段变了（多一个、少一个、数组顺序变了）都是新答案。
    // 纯函数、不看 key 的顺序：test/eff-poll.test.js 直接从这里的源码取它来跑。
    function pollSame(a,b){
      if(a===b)return true
      if(typeof a!=='object'||a===null||typeof b!=='object'||b===null)return false
      if(Array.isArray(a)!==Array.isArray(b))return false
      if(Array.isArray(a))return a.length===b.length&&a.every((x,i)=>pollSame(x,b[i]))
      const ka=Object.keys(a),kb=Object.keys(b)
      if(ka.length!==kb.length)return false
      return ka.every(k=>Object.prototype.hasOwnProperty.call(b,k)&&pollSame(a[k],b[k]))
    }
    // One poll for the sidebar and library. A visit pins each film's slot until we leave.
    let rows, listError, timer, generation=0, stranded=[]
    const subscribers = new Set()
    function publishList(next,error) {
      rows=next; listError=error
      subscribers.forEach(fn=>fn())
    }
    async function refreshList(quiet) {
      const token=++generation
      try {
        const data=await request('films')
        if(token!==generation)return
        const failed=data.migration?.failed||[]
        // A quiet (timer) poll that brought back exactly what is on screen is not published: nothing redraws.
        if(quiet===true&&!listError&&pollSame(rows,data.films)&&pollSame(stranded,failed))return
        stranded=failed;publishList(data.films)
      } catch(e) { if(token===generation) publishList(rows,e) }
    }
    function useFilms() {
      const [,refresh]=React.useReducer(n=>n+1,0)
      useEffect(()=>{
        subscribers.add(refresh)
        if(subscribers.size===1) {
          refreshList()
          timer=setInterval(()=>{if(!document.hidden) refreshList(true)},15000)
        } else refresh()
        return ()=>{subscribers.delete(refresh); if(!subscribers.size) clearInterval(timer)}
      },[])
      return rows
    }
    const group=(...children)=>h(Fragment,null,...children)
    const tool=(name,label,click,props={})=>btn(icon(name),click,'cb-tool',{title:t(label),'aria-label':t(label),...props})
    const sidOf=f=>f?.director?.id||f?.session?.id
    const time=s=>pad(Math.floor(s/60))+':'+pad(Math.floor(s%60))
    const media=(film,version)=>url('video',{film,version})
    const thumb=(film,version,shot)=>url('thumb',{film,version,shot})
    const failure=(err,retry)=>err&&h(Notice,{err,retry})
    function useLoad(path,params,enabled=true){
      const key=enabled?url(path,params):''
      const [value,set]=useState({})
      const [rev,reload]=React.useReducer(n=>n+1,0)
      const now=useRef(value);now.current=value
      const ticket=useRef(0)
      useEffect(()=>{
        if(!key)return
        const token=++ticket.current
        request(path,params).then(data=>{if(token===ticket.current)set({key,data})},error=>{if(token===ticket.current)set({key,error})})
        return ()=>{if(token===ticket.current)ticket.current++}
      },[key,rev])
      // 轮询：答案和手上的逐字段一样就不 setState（不重画）；变了才 set。reload() 仍然强制换一份。
      async function reloadSame(){
        if(!key)return
        const token=++ticket.current
        try{
          const data=await request(path,params)
          if(token!==ticket.current)return
          const cur=now.current
          if(cur.key===key&&pollSame(cur.data,data))return
          now.current={key,data};set({key,data})
        }catch(error){
          if(token!==ticket.current)return
          const cur=now.current
          if(cur.key===key&&cur.error&&String(cur.error)===String(error))return
          now.current={key,error};set({key,error})
        }
      }
      return {...(value.key===key?value:{}),reload,reloadSame}
    }
    function Cover({film,label=film.latest?.label}){
      const {data}=useLoad('shots',{film:film.id,version:label},!!label)
      const shot=data?.shots[Math.min(3,data.shots.length-1)]
      return div('cb-print',h('strong',null,film.title),shot&&h('img',{src:thumb(film.id,label,shot.id),alt:'',loading:'lazy',
        onLoad:e=>{e.target.hidden=false},onError:e=>{e.target.hidden=true}}))
    }
    function Finder({q,set,label}){
      return div('cb-line',icon('search'),h('input',{autoFocus:true,value:q,'aria-label':t(label),onChange:e=>set(e.target.value),
        onKeyDown:e=>{if(e.key==='Escape')set(null)}}),tool('close','关闭',()=>set(null)))
    }
    // The films themselves (their covers, rename, copy, delete, the bin) live in the films rail: 12-rail.js.

    // Old deliveries sometimes contain production codes in prose. Never use shot.note as a caption.
    const words=text=>String(text||'').replace(/\b(?:[vtcsfbde]\d+[a-z0-9_-]*|f_\w+|fsum\d+|\d+:\d+\+\d+)\b/gi,'').trim()
    function changes(v,kind){
      return (v[kind]||[]).flatMap((item,i)=>{
        const ids=item.shots?.length?item.shots:[null]
        return ids.map(shot=>({key:kind+i+'/'+shot,kind,index:i,ack:item.ack||null,shot,say:words(item.say??item)}))
      })
    }
    function tasksFor({film,versions,notes}){
      const v=versions.at(-1)
      if(!v)return []
      const unseen=film.seen!==v.label
      const tasks=unseen?changes(v,'changed').filter(x=>x.shot&&!x.ack):[]
      for(const n of notes.filter(n=>n.answer?.version===v.label||n.state==='review')){
        const shot=n.answer?.shots?.[0]||n.shot?.id
        const item=tasks.find(x=>x.shot===shot&&!x.note)
        if(item)item.note=n
        else if(n.state==='review')tasks.push({kind:'changed',key:n.id,note:n,shot,say:words(n.answer?.text)})
      }
      for(const q of v.decide||[]){
        if(!notes.some(n=>n.decision?.version===v.label&&n.decision.id===q.id))
          tasks.push({key:'q/'+q.id,kind:'question',q,shot:q.options.find(o=>o.shot)?.shot})
      }
      if(unseen)tasks.push(...changes(v,'open').filter(x=>!x.ack))
      return tasks.filter(item=>!item.note||item.note.state==='review')
    }

    // ------------------------------------------------------------------ the films rail
    // A column of small covers (title, day, the lamp's count) that turns into a cover wall when dragged wide and into the
    // whole library when the board folds. The first row makes a new film. ⋯ or a right click: rename in place, copy,
    // delete. A deleted film can be taken back for five seconds where it was; then it waits under 最近删除, the last row.
    // Slim, a name takes two lines at most; resting on a row says the whole name and the day beside it, and a name is
    // written in a box beside its row, so the column and the picture stay where they are.
    // The order is the order films were first seen in (new ones on top, a copy right under its film): a refresh never
    // reshuffles what he is looking at.
    const railOrder=new Map()
    let railSeq=0
    // A film with no picture yet wears the first letter of its name.
    // <pure:rail>
    const railLetter=title=>([...String(title||'').trim()][0]||'').toUpperCase()
    // Beside a row, inside the shell: `room` is what is left under the top edge for a box this tall.
    const railBeside=(row,box,tall)=>({left:Math.round(row.right-box.left+10),
      top:Math.round(Math.max(8,Math.min(row.top-box.top+row.height/2-tall/2,box.height-tall-8)))})
    // </pure:rail>
    const railDay=f=>f.latest?.at||f.created
    function railRank(films){
      for(const f of films)if(!railOrder.has(f.id))railOrder.set(f.id,++railSeq)
      return films.slice().sort((a,b)=>railOrder.get(a.id)-railOrder.get(b.id))
    }
    const railIcon=(d,props={})=>h('svg',{width:18,height:18,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.8,
      strokeLinecap:'round',strokeLinejoin:'round',...props},h('path',{d}))
    const RAIL_PEN='M14.5 5.5l4 4M4.5 19.5l1-4.2L15.8 5a1.4 1.4 0 0 1 2 0l1.2 1.2a1.4 1.4 0 0 1 0 2L8.7 18.5z'
    const RAIL_COPY='M10.5 8h7A2.5 2.5 0 0 1 20 10.5v7a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 8 17.5v-7A2.5 2.5 0 0 1 10.5 8ZM16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8'
    const RAIL_BIN='M4.5 7h15M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7M6.5 7l.8 11.3c.1 1 .9 1.7 1.9 1.7h5.6c1 0 1.8-.7 1.9-1.7L17.5 7'
    const RAIL_MODELS='M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4'
    const RAIL_TASTE='M12 19.6S4.6 15.3 4.6 10a3.9 3.9 0 0 1 7.4-1.8A3.9 3.9 0 0 1 19.4 10c0 5.3-7.4 9.6-7.4 9.6Z'
    const RAIL_HELP='M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM9.6 9.6a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2 1-1.2 1.8M12 16.6v.1'
    const railDots=()=>h('svg',{width:18,height:18,viewBox:'0 0 24 24','aria-hidden':true,fill:'currentColor'},
      h('circle',{cx:6,cy:12,r:1.7}),h('circle',{cx:12,cy:12,r:1.7}),h('circle',{cx:18,cy:12,r:1.7}))
    // In place of the title while renaming or naming a new film: Enter or a click elsewhere keeps it, Esc lets it go.
    function RailName({value='',save,cancel,hint}){
      const [text,set]=useState(value),done=useRef(false)
      function finish(keep){
        if(done.current)return
        done.current=true
        const v=text.trim()
        if(keep&&v&&v!==value)save(v);else cancel()
      }
      return h('input',{className:'cb-rail-input',autoFocus:true,'aria-label':t('片名'),placeholder:hint,value:text,onChange:e=>set(e.target.value),
        onFocus:e=>e.target.select(),onBlur:()=>finish(true),onClick:e=>e.stopPropagation(),onPointerDown:e=>e.stopPropagation(),
        onKeyDown:e=>{e.stopPropagation();if(e.nativeEvent.isComposing)return;if(e.key==='Enter')finish(true);else if(e.key==='Escape')finish(false)}})
    }
    // The small cover: a shot of the newest cut. Moving across it shows the shot under the pointer, a line along the foot
    // says where; leaving puts the cover back.
    function RailThumb({film,skim=true}){
      const label=film.latest?.label,{data,error}=useLoad('shots',{film:film.id,version:label},!!label),[bad,broke]=useState(null)
      const shots=data?.shots||[],img=useRef(),at=useRef(-1)
      const cover=shots.length?thumb(film.id,label,shots[Math.min(3,shots.length-1)].id):null
      // The letter only once it is known there is no picture: a cover on its way is not a letter first.
      const blank=cover?bad===cover:!label||!!data||!!error
      function move(e){
        if(!skim||!shots.length||e.pointerType==='touch'||e.buttons)return
        const r=e.currentTarget.getBoundingClientRect(),fr=limit((e.clientX-r.left)/r.width,0,.999),i=Math.floor(fr*shots.length)
        e.currentTarget.style.setProperty('--sk',fr.toFixed(3))
        e.currentTarget.classList.add('cb-rail-skimming')
        if(i!==at.current&&img.current){at.current=i;img.current.src=thumb(film.id,label,shots[i].id)}
      }
      function leave(e){
        e.currentTarget.classList.remove('cb-rail-skimming')
        if(at.current>=0&&img.current&&cover){img.current.src=cover}
        at.current=-1
      }
      // The open film's lamp and this corner are one number at any time (19-said.js cbWaiting); other films: the list's.
      const {n:count,nod}=(useWaiting(),cbWaiting(film))
      return span('cb-rail-thumb',
        h('span',{className:'cb-rail-pic',onPointerMove:move,onPointerLeave:leave},
          blank?h('span',{className:'cb-rail-letter','aria-hidden':true},railLetter(film.title)):
            cover&&h('img',{ref:img,src:cover,alt:'',draggable:false,onError:e=>{e.target.style.opacity=0;if(at.current<0)broke(cover)},onLoad:e=>{e.target.style.opacity=''}}),
          h('i',{className:'cb-rail-skim'})),
        count>0&&span('cb-rail-corner'+(nod?' nod':''),h(LampIcon,{lit:true}),h('b',null,count)))
    }
    function RailItem({film,current,open,editing,rename,stopEdit,menu,more,leaving,fresh,point}){
      // 导演在不在做这部片：和板子上「现在」那一行同一个来源（18-turn.js turnDoing）。在做时这一行写出来，不用停上去才知道。
      // …and the same wording when it has gone quiet (ten minutes without a sign): not 导演在做 here and 没动静 there.
      const doing=turnDoing(film),stale=doing&&turnStale(film.work,Date.now())
      const meta=span('cb-rail-meta',editing?h(RailName,{value:film.title,save:rename,cancel:stopEdit}):
          h('b',null,doing&&h('i',{className:'cb-live'+(stale?' stale':''),title:film.work.say||undefined,'aria-hidden':true}),span('cb-rail-name',film.title)),
        doing?span('cb-rail-when doing'+(stale?' stale':''),t(stale?'导演没动静':'导演在做')):railDay(film)&&span('cb-rail-when',stamp(railDay(film))))
      const body=group(h(RailThumb,{film}),meta)
      return h('div',{className:'cb-rail-item'+(current?' cur':'')+(menu?' menu-open':'')+(leaving?' leaving':'')+(fresh?' appear':''),'data-rail':film.id,
        onPointerEnter:e=>{if(e.pointerType==='mouse'&&!e.buttons)point(film,e.currentTarget)},onPointerLeave:()=>point(null),
        onFocus:e=>{if(e.target.matches(':focus-visible'))point(film,e.currentTarget)},onBlur:()=>point(null),
        onContextMenu:e=>{if(editing)return;e.preventDefault();more(film,null,e.clientX,e.clientY)}},
        editing?div('cb-rail-entry',body):btn(body,()=>open(film),'cb-rail-entry',{'aria-current':current?'true':undefined}),
        !editing&&btn(railDots(),e=>more(film,e.currentTarget),'cb-rail-more',{'aria-label':t('更多'),'aria-expanded':!!menu}))
    }
    // Just deleted: the cover dimmed, 撤回 over it, the title greyed, a line along the foot running out in five seconds.
    // Like the board's 撤回 it goes when its cb-life line has run out, and the pointer resting on it holds the line.
    // Without `expire` it is a film under 最近删除: the same look, and nothing runs out.
    function RailGone({film,undo,expire}){
      const [held,hold]=useState(false)
      // Without motion there is no line to run out: five seconds by the clock instead.
      useEffect(()=>{
        if(!expire||!matchMedia('(prefers-reduced-motion: reduce)').matches)return
        const timer=setTimeout(expire,5000);return ()=>clearTimeout(timer)
      },[film.id])
      return h('div',{className:'cb-rail-item cb-rail-undo'+(held?' held':'')+(expire?'':' binned'),onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false)},
        div('cb-rail-entry',h(RailThumb,{film,skim:false}),span('cb-rail-meta',h('b',null,span('cb-rail-name',film.title)))),
        btn(span('',t('恢复')),undo,'cb-rail-takeback',{'aria-label':t('恢复')+' '+film.title}),
        expire&&h('i',{className:'cb-rail-life',onAnimationEnd:e=>{if(e.animationName==='cb-life')expire()}}))
    }
    function Rail({films,film,open,lib,slim}){
      useMidnight() // 「今天」→「昨天」：跨过本地午夜时重画一次（片子栏的月份/日期）
      const [menu,setMenu]=useState(null),[editing,edit]=useState(null),[gone,setGone]=useState(null)
      const [leaving,setLeaving]=useState(null),[fresh,setFresh]=useState(null),[bin,showBin]=useState(false),[error,fail]=useState()
      const root=useRef(),list=useRef(),busy=useRef(false)
      const [hint,setHint]=useState(null),[desk,setDesk]=useState(null),wait=useRef()
      // Resting on a row: its whole name and its day beside it. Slim says it for every film (the day is nowhere else);
      // a list only for a name it had to cut.
      function point(f,el){
        clearTimeout(wait.current)
        if(!f||menu||editing||lib)return setHint(null)
        const name=el.querySelector('.cb-rail-name')
        if(!slim&&!(name&&name.scrollHeight>name.clientHeight+1))return setHint(null)
        const show=()=>root.current&&el.isConnected&&setHint({id:f.id,...railBeside(el.getBoundingClientRect(),root.current.getBoundingClientRect(),52)})
        if(hint)show();else wait.current=setTimeout(show,280)
      }
      useEffect(()=>()=>clearTimeout(wait.current),[])
      useEffect(()=>{clearTimeout(wait.current);setHint(null)},[menu,editing,slim,film?.id])
      // Slim: where the box for a name stands, beside its row.
      useLayoutEffect(()=>{
        const row=slim&&editing&&[...root.current.querySelectorAll('[data-rail]')].find(x=>x.dataset.rail===editing)
        if(row)row.scrollIntoView({block:'nearest'})
        setDesk(row?railBeside(row.getBoundingClientRect(),root.current.getBoundingClientRect(),60):null)
      },[slim,editing])
      // The foot fades the list only while there is more under it.
      useLayoutEffect(()=>{const el=list.current;el.toggleAttribute('data-more',el.scrollHeight-el.clientHeight-el.scrollTop>4)})
      useEffect(()=>{
        const el=list.current,look=()=>el.toggleAttribute('data-more',el.scrollHeight-el.clientHeight-el.scrollTop>4)
        const roll=()=>{look();clearTimeout(wait.current);setHint(null)}
        const watch=new ResizeObserver(look)
        watch.observe(el);el.addEventListener('scroll',roll,{passive:true})
        return ()=>{watch.disconnect();el.removeEventListener('scroll',roll)}
      },[])
      // The first screen's 「开第一部片」 is this row's 新片 (17-guide.js); 模型 carries a dot while something he must have is missing.
      const models=useModels().list,lack=models?.lack||0
      useEffect(()=>{firstRun.newFilm=()=>{setMenu(null);edit('new')};return ()=>{firstRun.newFilm=null}},[])
      const all=railRank(films||[])
      const live=all.filter(f=>f.state!=='archived'||gone?.id===f.id)
      const deleted=all.filter(f=>f.state==='archived'&&gone?.id!==f.id).sort((a,b)=>String(b.archivedAt||'').localeCompare(String(a.archivedAt||'')))
      // A click anywhere else, or Esc, closes the menu.
      useEffect(()=>{
        if(!menu)return
        const down=e=>{if(!e.target.closest?.('.cb-rail-menu,.cb-rail-more'))setMenu(null)}
        const key=e=>{if(e.key==='Escape')setMenu(null)}
        document.addEventListener('pointerdown',down,true);document.addEventListener('keydown',key,true)
        return ()=>{document.removeEventListener('pointerdown',down,true);document.removeEventListener('keydown',key,true)}
      },[menu])
      useEffect(()=>{if(!deleted.length)showBin(false)},[deleted.length])
      // Opened at the foot of a full column, as many of its films as fit come into sight, 最近删除 itself staying on top.
      useEffect(()=>{if(bin)for(const el of [[...list.current.querySelectorAll('.binned')].pop(),list.current.querySelector('.cb-rail-binbtn')])el?.scrollIntoView({block:'nearest'})},[bin])
      function place(rows){++generation;publishList(rows)}
      async function update(f,patch){
        const r=await post('film.update',{film:f.id,...patch})
        if(r?.film)place((rows||[]).map(x=>x.id===r.film.id?r.film:x))
        refreshList()
        return r
      }
      function more(f,button,x,y){
        if(menu?.id===f.id&&button){setMenu(null);return}
        const box=root.current.getBoundingClientRect(),shell=root.current.parentElement.getBoundingClientRect()
        let left,top,from='top left'
        if(button){const r=button.getBoundingClientRect();left=r.right-box.left-160;top=r.bottom-box.top-4;from='top right';if(left<8){left=r.left-box.left+2;from='top left'}}
        else{left=x-box.left;top=y-box.top}
        left=limit(left,8-(box.left-shell.left),shell.right-box.left-168);top=limit(top,8,box.height-160)
        setMenu({id:f.id,left,top,from})
      }
      async function rename(f,title){
        edit(null)
        place((rows||[]).map(x=>x.id===f.id?{...x,title}:x))
        try{await update(f,{title})}catch(e){fail(e);refreshList()}
      }
      async function create(title){
        edit(null)
        try{
          const {film:made}=await post('film.new',{title})
          railOrder.set(made.id,-(++railSeq))
          place([made,...(rows||[]).filter(x=>x.id!==made.id)])
          setFresh(made.id);open(made)
        }catch(e){fail(e)}
      }
      // Copy: the film's conversation is forked first so the copy's director remembers it; a film nobody has talked to
      // yet (nothing to fork) gets a new conversation from the host instead.
      async function copy(f){
        setMenu(null)
        if(busy.current)return
        busy.current=true;fail()
        try{
          let session=null
          const sid=sidOf(f)
          if(sid&&host?.sessions?.fork)try{session=await host.sessions.fork({sessionId:sid,increaseTitle:true})}catch(e){console.warn('[clapperboard] fork',e)}
          const {film:made}=await post('film.copy',session?{film:f.id,session}:{film:f.id})
          const at=railOrder.get(f.id)??0
          for(const [k,v] of railOrder)if(v>at)railOrder.set(k,v+1)
          railOrder.set(made.id,at+1);railSeq++
          place([...(rows||[]).filter(x=>x.id!==made.id),made])
          setFresh(made.id)
          refreshList()
        }catch(e){fail(e)}finally{busy.current=false}
      }
      function del(f){
        setMenu(null)
        if(gone)expire()
        setLeaving(f.id)
        // The film on the board goes: the board moves to the next one down (or up, at the end).
        const rest=live.filter(x=>x.state!=='archived'),i=rest.findIndex(x=>x.id===f.id),next=rest[i+1]||rest[i-1]||null
        setTimeout(async()=>{
          try{
            if(film?.id===f.id)open(next)
            await update(f,{archived:true})
            setLeaving(null);setGone({id:f.id,current:film?.id===f.id})
          }catch(e){setLeaving(null);fail(e)}
        },200)
      }
      function expire(){setGone(null)}
      // 撤回 puts the film back where it was, and back on the board if it was there.
      async function restore(f,back){
        setGone(x=>x?.id===f.id?null:x)
        place((rows||[]).map(x=>x.id===f.id?{...x,state:'active',archivedAt:null}:x))
        if(back)open(f)
        try{await update(f,{archived:false});setFresh(f.id)}catch(e){fail(e)}
      }
      const menuFilm=menu&&all.find(f=>f.id===menu.id),hintFilm=hint&&live.find(f=>f.id===hint.id),inline=!slim&&editing
      const hintDoing=hintFilm&&turnDoing(hintFilm)
      return h('div',{className:'cb-rail'+(slim?' cb-rail-slim':''),ref:root},div('cb-rail-slab',
          lib&&stranded.length>0&&div('cb-stranded',span('',t('有 {n} 部旧片没搬过来').replace('{n}',stranded.length)),
            span('cb-strandednames',stranded.map(f=>f.name).join('、'))),
          h('div',{className:'cb-rail-list',ref:list},
            inline==='new'?div('cb-rail-item cb-rail-add cb-rail-naming',div('cb-rail-entry',span('cb-rail-thumb',railIcon('M12 6v12M6 12h12')),
              span('cb-rail-meta',h(RailName,{save:create,cancel:()=>edit(null),hint:t('给片子取个名字，按回车')})))):
              h('div',{className:'cb-rail-item cb-rail-add'+(editing==='new'?' menu-open':''),'data-rail':'new'},btn(group(span('cb-rail-thumb',railIcon('M12 6v12M6 12h12')),
                span('cb-rail-meta',h('b',null,t('新片')))),()=>edit('new'),'cb-rail-entry')),
            live.map(f=>f.id===gone?.id?h(RailGone,{key:f.id,film:f,undo:()=>restore(f,gone.current),expire}):
              h(RailItem,{key:f.id,film:f,current:film?.id===f.id,open,editing:inline===f.id,rename:title=>rename(f,title),stopEdit:()=>edit(null),
                menu:menu?.id===f.id||editing===f.id,more,leaving:leaving===f.id,fresh:fresh===f.id,point})),
            // 最近删除 is the last row, not a third thing at the foot: it opens in place, each film with 恢复 on it.
            deleted.length>0&&btn(h('span',null,t('最近删除'),' ',span('cb-rail-bincount',deleted.length)),()=>{setMenu(null);showBin(!bin)},
              'cb-rail-binbtn'+(bin?' on':''),{'aria-expanded':bin}),
            bin&&deleted.map(f=>h(RailGone,{key:f.id,film:f,undo:()=>restore(f)}))),
          h(Shelf,{film,lib}),
          failure(error||listError,refreshList),
          // The foot: 模型, 口味 and 怎么用, always there and in words.
          div('cb-rail-foot',
            btn(group(railIcon(RAIL_MODELS,{className:'cb-rail-footicon'}),span('',t('模型')),lack>0&&h('i',{className:'cb-rail-dot'})),()=>firstRun.open('models'),'cb-rail-footbtn',
              {title:lack>0?modelsTitle(models):undefined}),
            btn(group(railIcon(RAIL_TASTE,{className:'cb-rail-footicon'}),span('',t('口味'))),()=>firstRun.open('taste'),'cb-rail-footbtn'),
            btn(group(railIcon(RAIL_HELP,{className:'cb-rail-footicon'}),span('',t('怎么用'))),()=>firstRun.open('guide'),'cb-rail-footbtn'))),
        menuFilm&&div('cb-rail-menu',h('div',{style:{left:menu.left+'px',top:menu.top+'px',transformOrigin:menu.from},role:'menu'},
          btn(group(railIcon(RAIL_PEN),t('改名')),()=>{setMenu(null);edit(menuFilm.id)},'',{role:'menuitem'}),
          btn(group(railIcon(RAIL_COPY),t('复制')),()=>copy(menuFilm),'',{role:'menuitem'}),
          h('hr'),
          btn(group(railIcon(RAIL_BIN),t('删除')),()=>del(menuFilm),'',{role:'menuitem'}))),
        slim&&editing&&desk&&h('div',{className:'cb-rail-desk',key:editing,style:{left:desk.left+'px',top:desk.top+'px'}},
          editing==='new'?h(RailName,{save:create,cancel:()=>edit(null),hint:t('给片子取个名字，按回车')}):
            h(RailName,{value:all.find(f=>f.id===editing)?.title||'',save:title=>rename(all.find(f=>f.id===editing),title),cancel:()=>edit(null)})),
        hintFilm&&h('div',{className:'cb-rail-hint','aria-hidden':true,style:{left:hint.left+'px',top:hint.top+'px'}},h('b',null,hintFilm.title),
          slim&&(hintDoing||railDay(hintFilm))&&span('',hintDoing?t(turnStale(hintFilm.work,Date.now())?'导演没动静':'导演在做'):stamp(railDay(hintFilm)))))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-rail{--stage:light-dark(#161618,#0B0B0D);--well:light-dark(#0D0D0F,#050506);--raise:light-dark(#26262B,#212125);
  --raise-2:light-dark(#323238,#2D2D32);--hair:rgba(255,255,255,.09);--ink:#F2F2F0;--sub:#AEAEB4;--dim:#808087;--lamp:#FFB71B;
  --paper:var(--stage);--panel:var(--raise);--chip:var(--raise-2);--tray:var(--well);--edge:var(--hair);
  --focus:color-mix(in oklab,var(--accent) 55%,var(--white));
  --tint:color-mix(in srgb,var(--accent) 28%,transparent);--blue:color-mix(in oklab,var(--accent) 38%,var(--white));
  --shadow:0 0 0 1px var(--hair),0 8px 20px rgba(0,0,0,.45);
  flex:none;width:var(--cb-rail-w,248px);padding:12px 0 12px 12px;display:flex;position:relative;color:var(--ink)}
 .cb-split-lib .cb-rail{flex:1;width:auto}
 .cb-split-narrow .cb-rail{padding:12px}
 .cb-rail-slab{flex:1;min-width:0;display:flex;flex-direction:column;border-radius:16px;background:var(--stage);overflow:hidden;
  box-shadow:inset 0 0 0 1px light-dark(transparent,rgba(255,255,255,.07))}
 .cb-rail .cb-stranded{margin:12px 12px 0}
 .cb-rail-list{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:8px;scrollbar-width:none}
 .cb-rail-list[data-more]{-webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent);mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent)}
 .cb-rail-list::-webkit-scrollbar{display:none}
 .cb-rail-item{position:relative;isolation:isolate;border-radius:8px;transition:transform 240ms var(--curve),opacity 240ms var(--curve)}
 .cb-rail-item+.cb-rail-item{margin-top:2px}
 .cb-rail-item::before{content:'';position:absolute;inset:0;border-radius:inherit;background:var(--raise);opacity:0;transition:opacity 140ms var(--curve);z-index:-1;pointer-events:none}
 .cb-rail-item:hover::before,.cb-rail-item.menu-open::before{opacity:1}
 .cb-rail .cb-rail-entry{display:flex;align-items:center;justify-content:flex-start;gap:12px;width:100%;height:auto;min-height:60px;padding:4px 8px;border-radius:8px;
  text-align:left;font-weight:400;color:var(--ink)}
 .cb-rail button.cb-rail-entry:hover{background-color:transparent}
 .cb-rail-thumb{position:relative;flex:none;width:72px;aspect-ratio:16/9;border-radius:8px;background:var(--raise)}
 .cb-rail-pic{position:absolute;inset:0;border-radius:inherit;overflow:hidden;display:block}
 .cb-rail-pic img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;-webkit-user-drag:none}
 .cb-rail-letter{position:absolute;inset:0;display:grid;place-items:center;color:var(--sub);font-size:22px;line-height:1;font-weight:600}
 .cb-rail-item.cur .cb-rail-letter{color:var(--ink)}
 .cb-rail-thumb::after{content:'';position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px var(--hair);pointer-events:none}
 .cb-rail-item.cur .cb-rail-thumb::after{box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-rail-skim{position:absolute;left:0;right:0;bottom:0;height:3px;opacity:0;pointer-events:none;transition:opacity 140ms var(--curve)}
 .cb-rail-skim::before,.cb-rail-skim::after{content:'';position:absolute;inset:0}
 .cb-rail-skim::before{background:var(--hair)}
 .cb-rail-skim::after{background:var(--ink);transform-origin:left;transform:scaleX(var(--sk,0))}
 .cb-rail-skimming .cb-rail-skim{opacity:1}
 .cb-rail-meta{flex:1;min-width:0;padding-right:24px;display:flex;flex-direction:column}
 .cb-rail-meta b{display:flex;align-items:center;gap:6px;min-width:0;font-size:14px;line-height:18px;font-weight:600;letter-spacing:.02em}
 /* a name is read to its end: two lines, then the box beside the row has the rest */
 .cb-rail-name{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;text-wrap:balance}
 /* no word from the director for ten minutes: the row goes quiet with the 现在 line (no pulse, no blue) */
 .cb-rail-when.doing.stale{color:var(--dim)}
 .cb-rail .cb-live.stale{background:var(--dim)}
 .cb-rail .cb-live.stale::after{display:none}
 .cb-rail-when{margin-top:1px;font-size:13px;line-height:18px;color:var(--dim);white-space:nowrap;font-variant-numeric:tabular-nums}
 .cb-rail .cb-rail-input{display:block;width:calc(100% + 30px);height:28px;min-height:0;margin:-4px 0 -4px -6px;padding:0 8px;border-radius:4px;
  background:var(--well);color:var(--ink);font-size:14px;font-weight:600;letter-spacing:.02em;box-shadow:inset 0 0 0 1.5px var(--accent)}
 .cb-rail .cb-rail-more{position:absolute;right:0;top:50%;margin-top:-22px;width:44px;height:44px;padding:0;opacity:0;z-index:2;color:var(--sub);border-radius:50%}
 .cb-rail .cb-rail-more:hover{background-color:transparent;color:var(--ink)}
 .cb-rail-more svg{width:30px;height:30px;padding:6px;border-radius:50%}
 .cb-rail-more:hover svg{background:var(--raise-2)}
 .cb-rail-item:is(:hover,:focus-within,.menu-open) .cb-rail-more{opacity:1}
 @media(hover:none){.cb-rail .cb-rail-more{opacity:1}}
 .cb-rail-corner{position:absolute;top:4px;right:4px;z-index:1;display:flex;align-items:center}
 .cb-rail-corner .cb-bulb{display:none}
 .cb-rail-corner b{display:block;min-width:17px;height:17px;padding:0 4px;border-radius:4px;background:var(--lamp);color:var(--black);
  font:800 13px/17px system-ui;text-align:center;box-shadow:0 0 0 2px var(--stage)}
 .cb-rail-corner.nod b{background:var(--pink)}
 /* 新片 is a button, not a film without a picture */
 .cb-rail-add .cb-rail-entry{min-height:44px;padding:0 12px;gap:8px;background-color:var(--raise)}
 .cb-rail .cb-rail-add button.cb-rail-entry:hover{background-color:var(--raise-2)}
 .cb-rail-add .cb-rail-thumb{display:grid;place-items:center;width:18px;aspect-ratio:auto;background:transparent;color:var(--ink)}
 .cb-rail-add .cb-rail-thumb::after{display:none}
 .cb-rail-add .cb-rail-meta{padding:0}
 .cb-rail-item.cb-rail-add+.cb-rail-item{margin-top:8px}
 .cb-rail-item.appear{animation:cb-rail-in 240ms var(--curve)}
 @keyframes cb-rail-in{from{opacity:0;transform:translateY(-10px) scale(.97)}}
 .cb-rail-item.leaving{opacity:0;transform:translateX(-28px);pointer-events:none}
 .cb-rail-undo::before{display:none}
 .cb-rail-undo .cb-rail-pic{opacity:.32}
 .cb-rail-undo .cb-rail-corner{display:none}
 .cb-rail-undo .cb-rail-meta b{color:var(--dim);font-weight:500}
 .cb-rail .cb-rail-takeback{position:absolute;left:8px;top:50%;width:72px;height:44px;margin-top:-22px;padding:0;z-index:2}
 .cb-rail .cb-rail-takeback:hover{background-color:transparent}
 .cb-rail-takeback span{display:block;height:32px;padding:0 12px;border-radius:999px;background:var(--raise-2);color:var(--ink);
  font-size:13px;line-height:32px;font-weight:600}
 .cb-rail-life{position:absolute;left:8px;right:8px;bottom:2px;height:2px;border-radius:1px;background:var(--sub);opacity:.8;transform-origin:left;
  animation:cb-life 5s linear forwards;pointer-events:none}
 .cb-rail-undo.held .cb-rail-life{animation-play-state:paused}
 .cb-rail-foot{flex:none;display:flex;align-items:center;height:56px;padding:0 8px;box-shadow:0 -1px 0 var(--hair);container-type:inline-size}
 .cb-rail .cb-rail-footbtn{position:relative;flex:none;height:44px;padding:0 12px;gap:8px;border-radius:8px;color:var(--sub);font-size:13px;font-weight:600;white-space:nowrap}
 .cb-rail .cb-rail-footbtn:hover{background-color:var(--raise);color:var(--ink)}
 .cb-rail-dot{align-self:flex-start;flex:none;width:8px;height:8px;margin:11px -4px 0 -3px;border-radius:50%;background:var(--pink)}
 @container (width < 272px){.cb-rail-footicon{display:none}}
 /* naming a new film in the column: the whole row is the box, so its hint is read to the end */
 .cb-split-root:not(.cb-split-wall) .cb-rail-naming .cb-rail-thumb{display:none}
 .cb-split-root:not(.cb-split-wall) .cb-rail-naming .cb-rail-meta{padding-right:0}
 .cb-split-root:not(.cb-split-wall) .cb-rail-naming .cb-rail-input{width:100%;height:44px;margin:0;padding:0 12px;border-radius:8px}
 .cb-split-root:not(.cb-split-wall) .cb-rail-naming .cb-rail-entry{padding:0;background:none}
 .cb-rail .cb-rail-input::placeholder{color:var(--dim);font-weight:400;letter-spacing:0}
 .cb-rail .cb-rail-binbtn{width:100%;height:44px;margin-top:8px;padding:0 8px;gap:8px;justify-content:flex-start;border-radius:8px;color:var(--dim);font-size:13px;font-weight:500;white-space:nowrap}
 .cb-rail .cb-rail-binbtn:is(.on,:hover){color:var(--ink);background-color:var(--raise)}
 .cb-rail-bincount{margin-left:4px;font-variant-numeric:tabular-nums}
 /* beside a row: the whole name with its day, and the box a name is written in */
 .cb-rail-hint,.cb-rail-desk{position:absolute;z-index:30;border-radius:12px;background:var(--raise);box-shadow:var(--shadow);color:var(--ink);transform-origin:0 50%;animation:cb-pop 140ms var(--curve)}
 .cb-rail-hint{display:flex;flex-direction:column;width:max-content;max-width:280px;padding:8px 12px;pointer-events:none}
 .cb-rail-hint b{font-size:14px;line-height:18px;font-weight:600;overflow-wrap:anywhere}
 .cb-rail-hint span{font-size:13px;line-height:18px;color:var(--sub);font-variant-numeric:tabular-nums}
 .cb-rail-desk{width:280px;padding:8px}
 .cb-rail .cb-rail-desk .cb-rail-input{width:100%;height:44px;margin:0;padding:0 12px;border-radius:8px}
 .cb-rail-menu>div{position:absolute;z-index:30;padding:6px;border-radius:12px;background:var(--raise);box-shadow:var(--shadow);color:var(--ink);
  animation:cb-pop 240ms cubic-bezier(.34,1.56,.64,1)}
 .cb-rail-menu>div{min-width:160px}
 .cb-rail-menu button{width:100%;justify-content:flex-start;gap:12px;padding:0 16px 0 12px;border-radius:8px;font-size:14px;white-space:nowrap}
 .cb-rail-menu button:hover{background-color:var(--raise-2)}
 .cb-rail-menu svg{color:var(--sub)}
 .cb-rail-menu hr{border:0;height:1px;background:var(--hair);margin:4px 6px}
 .cb-split-wall .cb-rail-list{display:grid;grid-template-columns:repeat(var(--cb-rail-cols,2),minmax(0,1fr));gap:18px 16px;align-content:start;padding:16px 16px 8px}
 .cb-split-wall .cb-rail-item{margin:0}
 .cb-split-wall .cb-rail-item::before{display:none}
 .cb-split-wall .cb-rail-entry{display:block;height:auto;padding:0;border-radius:0}
 .cb-split-wall .cb-rail-thumb{display:block;width:100%;transition:transform 240ms var(--curve)}
 .cb-split-wall .cb-rail-add .cb-rail-entry{padding:0;background:none}
 .cb-split-wall .cb-rail-add .cb-rail-thumb{display:grid;width:100%;aspect-ratio:16/9;background:var(--raise)}
 .cb-split-wall .cb-rail-item.cb-rail-add+.cb-rail-item{margin:0}
 .cb-split-wall .cb-rail-binbtn{grid-column:1/-1;justify-self:start;width:auto;margin:0}
 .cb-split-wall button.cb-rail-entry:hover .cb-rail-thumb{transform:translateY(-2px)}
 .cb-split-wall .cb-rail-meta{padding:9px 40px 0 2px}
 .cb-split-wall .cb-rail-meta b{font-size:16px;line-height:24px}
 .cb-split-wall .cb-rail-input{font-size:16px;height:32px;width:calc(100% + 38px)}
 .cb-split-wall .cb-rail-more{top:auto;bottom:4px;margin:0;right:-6px}
 .cb-split-wall .cb-rail-corner{top:8px;right:8px;height:40px;padding:0 8px 0 4px;gap:2px;border-radius:12px;background:rgba(10,10,12,.72);color:var(--ink)}
 .cb-split-wall .cb-rail-corner .cb-bulb{display:block;width:26px;height:26px}
 .cb-split-wall .cb-rail-corner b{min-width:20px;height:20px;padding:0 5px;border-radius:4px;font-size:13px;line-height:20px;box-shadow:none}
 .cb-split-wall .cb-rail-add svg{width:34px;height:34px}
 .cb-split-wall .cb-rail-takeback{left:0;right:0;top:0;width:auto;margin:0;height:auto;aspect-ratio:16/9}
 .cb-split-wall .cb-rail-life{left:0;right:0;bottom:auto;top:calc(100% - 2px)}
 /* slim: the cover and its name under it. The day is in the box beside the row; the words 新片 / 模型 / 怎么用 stay. */
 .cb-rail-slim .cb-rail-list{padding:8px 4px}
 .cb-rail-slim .cb-rail-item+.cb-rail-item{margin-top:4px}
 .cb-rail-slim .cb-rail-entry{flex-direction:column;justify-content:center;gap:4px;min-height:0;padding:4px}
 .cb-rail-slim .cb-rail-thumb{border-radius:4px}
 .cb-rail-slim .cb-rail-meta{flex:none;width:100%;padding:0;align-items:center}
 .cb-rail-slim .cb-rail-meta b{max-width:100%;gap:4px;font-size:13px;font-weight:500;letter-spacing:0;color:var(--sub);text-align:center}
 .cb-rail-slim .cb-rail-item.cur .cb-rail-meta b{color:var(--ink);font-weight:600}
 .cb-rail-slim .cb-rail-when{display:none}
 .cb-rail-slim .cb-rail-add .cb-rail-entry{flex-direction:row;min-height:44px;gap:4px;padding:0}
 .cb-rail-slim .cb-rail-add .cb-rail-thumb{width:14px}
 .cb-rail-slim .cb-rail-add .cb-rail-thumb svg{width:14px;height:14px}
 .cb-rail-slim .cb-rail-add .cb-rail-meta{width:auto}
 .cb-rail-slim .cb-rail-add .cb-rail-meta b{color:var(--ink)}
 /* the picture is 72 by 40: a 44 square over it would take the presses meant for the film, so this one is as big as it looks */
 .cb-rail-slim .cb-rail-more{left:6px;right:auto;top:6px;margin:0;width:26px;min-width:0;height:26px;min-height:0}
 .cb-rail-slim .cb-rail-more svg{width:26px;height:26px;padding:5px;background:rgba(10,10,12,.72)}
 .cb-rail-slim .cb-rail-takeback{left:50%;top:2px;width:72px;margin:0 0 0 -36px}
 .cb-rail-slim .cb-rail-binbtn{justify-content:center;padding:0}
 .cb-rail-slim .cb-rail-bincount{margin-left:0}
 /* English is longer than the column: a second line, still inside the 44 */
 .cb-rail-slim :is(.cb-rail-binbtn,.cb-rail-footbtn){white-space:normal;text-align:center;line-height:16px}
 .cb-rail-slim .cb-rail-foot{flex-direction:column;align-items:stretch;height:auto;padding:4px;gap:0}
 .cb-rail-slim .cb-rail-footbtn{width:100%;padding:0 4px;font-weight:500}
 .cb-rail-slim .cb-rail-footicon{display:none}
}
`)
    // ------------------------------------------------------------------ the shelf (task AI)
    // Shots kept to use in another film: one shelf for every film (GET shelf, newest first) at the foot of the films
    // column, not drawn while empty, growing out of the column's foot when the first shot comes in. In: 收藏 on the picked
    // shot's row (44-pick.js), or a strip cell dropped on .cb-shelf (cbShelfAdd, called by the strip). Out: a press on a
    // tile grows 用在这里 over it (after the picked shot, else the one under the playhead), or the tile is dragged onto
    // the strip (15-shelf-drag.js). The × on a tile takes it off, with 撤回 in its place for five seconds.
    let shelfItems=null,shelfGen=0,shelfSeq=0
    const shelfSubs=new Set()
    const shelfPublish=next=>{shelfItems=next;shelfSubs.forEach(fn=>fn())}
    async function shelfRefresh(){
      const token=++shelfGen
      try{
        const list=await request('shelf')
        if(token===shelfGen)shelfPublish([...(shelfItems||[]).filter(x=>x.pending),...(Array.isArray(list)?list:[])])
      }catch(e){if(token===shelfGen&&!shelfItems)shelfPublish([])}
    }
    function useShelf(){
      const [,paint]=React.useReducer(n=>n+1,0)
      useEffect(()=>{shelfSubs.add(paint);if(!shelfItems)shelfRefresh();return ()=>{shelfSubs.delete(paint)}},[])
      return shelfItems||[]
    }
    const rr=(x,y,w,h,r)=>`M${x+r} ${y}h${w-2*r}a${r} ${r} 0 0 1 ${r} ${r}v${h-2*r}a${r} ${r} 0 0 1 -${r} ${r}h${2*r-w}a${r} ${r} 0 0 1 -${r} -${r}v${2*r-h}a${r} ${r} 0 0 1 ${r} -${r}z`
    // The tray: three tiles and a plus where the fourth goes.
    paths.shelf=rr(3,5,8,5.5,1.4)+rr(13,5,8,5.5,1.4)+rr(3,13.5,8,5.5,1.4)+'M17 13.5v5.5M14.25 16.25h5.5'

    // The board in view tells the shelf what it shows: film, cut, shots, the one under the playhead, the picked one.
    // Called from usePick; gives back the 收藏 button for the picked shot's row. Which take that is (his cut may play
    // another take of it) the strip says: cbCutHere(), the one place for what is in front of him.
    const shelfHere={now:null}
    function useShelfHere(o,picked){
      shelfHere.now={film:o.id,version:o.label,fps:o.v?.fps,shots:o.shots||[],shot:o.shot,picked,sid:o.sid,setOffer:o.setOffer,fail:o.fail}
      useEffect(()=>()=>{if(shelfHere.now?.film===o.id)shelfHere.now=null},[o.id])
      return picked&&btn(group(icon('shelf'),span('cb-pick-word',t('收藏'))),e=>cbShelfAdd([cbCutHere()],{from:e.currentTarget,offer:true}),
        'cb-pick-thin cb-pick-wordy cb-shelf-keep',{key:'shelf','aria-label':t('收藏'),'data-tip':t('收藏这个镜头，别的片也能用')})
    }
    const shelfCurve='cubic-bezier(.2,1.1,.4,1)'
    const shelfStill=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
    const shelfShell=()=>document.querySelector('.cb-split-root')
    const shelfTile=(key,by='k')=>document.querySelector('.cb-shelf-tray [data-'+by+'="'+key+'"]')
    const shelfShown=el=>!!el&&el.getClientRects().length>0
    function shelfCellRect(index){
      const cell=index>=0&&document.querySelectorAll('.cb-reel>.cb-cell')[index]
      const r=cell?.getBoundingClientRect()
      return r&&r.width?r:null
    }
    // A picture of the shot flying from rect a to rect b, drawn in the shell so the films column's edge does not cut it;
    // it sits at b and the flight is a transform from a. Transform and opacity only.
    function shelfFly(src,a,b,{fade=false,back=false,done}={}){
      const shell=shelfShell()
      if(!shell||!a||!b||shelfStill()){done?.();return}
      const box=shell.getBoundingClientRect(),g=document.createElement('div'),img=document.createElement('img')
      g.className='cb-shelf-ghost';img.src=src;img.alt='';g.append(img)
      Object.assign(g.style,{left:b.left-box.left+'px',top:b.top-box.top+'px',width:b.width+'px',height:b.height+'px'})
      shell.append(g)
      const from=`translate(${a.left-b.left}px,${a.top-b.top}px) scale(${a.width/b.width},${a.height/b.height})`
      const anim=g.animate([{transform:from,opacity:1},{transform:'none',opacity:fade?0:1}],{duration:back?240:260,easing:back?'cubic-bezier(.3,0,.2,1)':shelfCurve})
      anim.onfinish=anim.oncancel=()=>{g.remove();done?.()}
    }
    // With the films column folded the shots fly into its switch, which bumps and counts them for a moment.
    const shelfRailBtn=()=>[...document.querySelectorAll('.cb-split-railbtn')].find(b=>b.offsetWidth>0)
    function shelfBump(n){
      const b=shelfRailBtn()
      if(!b)return
      const total=(+b.dataset.cbShelf||0)+n
      b.dataset.cbShelf=String(total)
      clearTimeout(b.cbShelfTimer)
      b.animate?.([{transform:'scale(1)'},{transform:'scale(1.18)'},{transform:'scale(1)'}],{duration:260,easing:shelfCurve})
      b.cbShelfTimer=setTimeout(()=>{delete b.dataset.cbShelf},2400)
    }
    function shelfLand(keys,starts,srcs){
      const box=r=>{const s=r.width/56;return {left:r.left+r.width/2-28,top:r.top+r.height/2-16,width:56,height:31.5,s}}
      keys.forEach((key,i)=>{
        const tile=shelfTile(key),grid=tile?.closest('.cb-shelf-grid')
        if(shelfShown(tile)){
          if(grid)grid.scrollTop=0
          tile.classList.add('landing')
          shelfFly(srcs[i],starts[i],tile.getBoundingClientRect(),{done:()=>{tile.classList.remove('landing');tile.classList.add('pop')}})
        }else if(document.querySelector('.cb-shelf-head')?.offsetWidth){
          // The tray folded under its 收藏 head: into the head.
          shelfFly(srcs[i],starts[i],box(document.querySelector('.cb-shelf-head').getBoundingClientRect()),{fade:true})
        }else{
          const b=shelfRailBtn()
          shelfFly(srcs[i],starts[i],b&&box(b.getBoundingClientRect()),{fade:true,done:i?undefined:()=>shelfBump(keys.length)})
        }
      })
    }
    // Put cells of the strip on the shelf, each as it really plays (cells as cbCutHere() / ct.cell(i) give them: film,
    // version, shot, index; a shelf clip is on the shelf already): new tiles appear at once and the shots fly into them
    // from their cells; a shot already on the shelf is not added twice (its tile pops). A failure sends them back where
    // they came from. One take a time: cells of another version than the first wait for another call.
    function cbShelfAdd(cells,opts={}){
      const here=shelfHere.now
      const first=(cells||[]).find(c=>c?.shot&&c.version&&!c.shelf&&c.film===here?.film)
      const list=first?cells.filter(c=>c?.shot&&!c.shelf&&c.film===first.film&&c.version===first.version):[]
      const ids=[...new Set(list.map(c=>c.shot))].slice(0,24),version=first?.version
      if(!here||!ids.length)return Promise.resolve(null)
      const known=new Set((shelfItems||[]).filter(x=>!x.pending).map(x=>x.id))
      const title=(rows||[]).find(f=>f.id===here.film)?.title||''
      const temp=ids.map(shot=>({id:'new'+(++shelfSeq),pending:true,src:thumb(here.film,version,shot),from:{film:here.film,title}}))
      const starts=ids.map(id=>shelfCellRect(list.find(c=>c.shot===id).index)||opts.from?.getBoundingClientRect())
      // Newest first, as the shelf keeps them: the last of the shots on top.
      shelfPublish([...[...temp].reverse(),...(shelfItems||[])])
      requestAnimationFrame(()=>requestAnimationFrame(()=>shelfLand(temp.map(x=>x.id),starts,temp.map(x=>x.src))))
      return post('shelf.add',{film:here.film,version,shots:ids}).then(r=>{
        const items=r.items||[],fresh=items.filter(x=>!known.has(x.id))
        // The new tiles keep their place (and key) while they turn into the real ones (items come in the order of the shots).
        const swap=new Map(items.map((x,i)=>[x.id,temp[i]?.id]))
        shelfPublish([...fresh.map(x=>({...x,key:swap.get(x.id)})).reverse(),...(shelfItems||[]).filter(x=>!temp.includes(x)&&!fresh.some(y=>y.id===x.id))])
        items.filter(x=>known.has(x.id)).forEach(x=>{const el=shelfTile(x.id,'id');el?.classList.remove('pop');void el?.offsetWidth;el?.classList.add('pop')})
        if(opts.offer&&fresh.length)here.setOffer?.({id:'shelf'+performance.now(),kind:'shelf',act:()=>shelfTakeOff(fresh)})
        return items
      },e=>{
        temp.forEach((x,i)=>{const el=shelfTile(x.id);if(shelfShown(el))shelfFly(x.src,el.getBoundingClientRect(),starts[i],{back:true})})
        shelfPublish((shelfItems||[]).filter(x=>!temp.includes(x)))
        here.fail?.(e)
        return null
      })
    }
    // 撤回 of 收藏: the tiles it added go again.
    async function shelfTakeOff(list){
      for(const x of list){try{await post('shelf.remove',{id:x.id})}catch(e){if(e.code!=='no_item')throw e}}
      shelfPublish((shelfItems||[]).filter(x=>!list.some(y=>y.id===x.id)))
    }
    // 用在这里: after the cell in front of him (the picked one is the one under the playhead), as the strip has it now:
    // his cut when it is up, else the director's (cbCutIndexAfter). It goes in as one more step of his cut (cbCutInsert),
    // into the board it was asked on only. A cut of another frame rate, or a strip that cannot take it (his cut sent,
    // the director's up over his own): the picture flies at the strip, springs back, and the tile shakes.
    function shelfGap(index){
      const cells=document.querySelectorAll('.cb-reel>.cb-cell'),a=cells[index-1]?.getBoundingClientRect(),b=cells[index]?.getBoundingClientRect()
      const r=a||b
      if(!r)return null
      const x=a?a.right:b.left,w=r.height*16/9
      return {left:x-w/2,top:r.top,width:w,height:r.height}
    }
    async function shelfUse(it,tile,shake){
      const here=shelfHere.now
      if(!here||!tile)return
      const index=cbCutIndexAfter()
      const src=url('shelf.thumb',{id:it.id}),a=tile.getBoundingClientRect(),b=index<0?null:shelfGap(index)
      const bounce=()=>shelfFly(src,a,b,{done:()=>shelfFly(src,b,a,{back:true,done:shake})})
      if(index<0||it.fps&&here.fps&&Math.abs(it.fps-here.fps)>1e-3)return bounce()
      shelfFly(src,a,b,{fade:true})
      try{if(await cbCutInsert({shelf:it.id,frames:it.frames,thumb:src},index,true)===false)bounce()}catch(e){bounce()}
    }
    // ×: the tile goes from the tray at once and 撤回 stands in its place for five seconds; the shelf itself is not touched
    // until then, so 撤回 just puts it back. When the five seconds are up (or the page goes away) it is removed for real;
    // a tile a cut still uses comes back where it was with a small shake: a cut list on Host (409 in_use), or a cut of his
    // on this page, kept or not (cbCutHolds; the page going away leaves such a tile alone too).
    const shelfGone={now:null}
    function shelfSendGone(){
      const g=shelfGone.now
      if(!g)return
      shelfGone.now=null
      if(cbCutHolds(g.it.id))return
      try{fetch(url('shelf.remove'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:g.it.id}),keepalive:true})}catch{}
    }
    addEventListener('pagehide',shelfSendGone)
    async function shelfExpire(g,setGone,shake){
      if(!g)return
      if(shelfGone.now===g)shelfGone.now=null
      const at=Math.max(0,(shelfItems||[]).findIndex(x=>x.id===g.it.id))
      shelfPublish((shelfItems||[]).filter(x=>x.id!==g.it.id))
      setGone(x=>x===g?null:x)
      const back=()=>{const now=shelfItems||[];if(!now.some(x=>x.id===g.it.id))shelfPublish([...now.slice(0,at),g.it,...now.slice(at)])}
      if(cbCutHolds(g.it.id)){back();requestAnimationFrame(shake);return}
      try{await post('shelf.remove',{id:g.it.id})}
      catch(e){
        if(e.code==='no_item')return
        back()
        if(e.code==='in_use')requestAnimationFrame(shake)
      }
    }
    // A strip cell picked up (the strip puts cb-cut-lifting on the shell): the tray shows even when empty; with the films
    // column folded the films switch takes the drop instead (it carries cb-shelf while the cell is up).
    function useShelfLifting(){
      const [on,set]=useState(false)
      useEffect(()=>{
        const root=document.querySelector('.cb-split-root')
        if(!root)return
        const look=()=>{
          const lifting=root.classList.contains('cb-cut-lifting'),b=shelfRailBtn()
          set(lifting)
          b?.classList.toggle('cb-shelf',lifting&&root.classList.contains('cb-split-norail'))
          if(!lifting)b?.classList.remove('cb-shelf-over')
        }
        look()
        const mo=new MutationObserver(look);mo.observe(root,{attributes:true,attributeFilter:['class']})
        return ()=>mo.disconnect()
      },[])
      return on
    }
    // The film a tile came from, as a small round cover in its corner: that film's own cover (the 4th shot of its newest cut).
    const shelfCovers=new Map()
    function shelfCover(id){
      const f=(rows||[]).find(x=>x.id===id),label=f?.latest?.label
      if(!label)return Promise.resolve(null)
      const key=id+'/'+label
      if(!shelfCovers.has(key))shelfCovers.set(key,request('shots',{film:id,version:label}).then(d=>{
        const s=d?.shots||[];return s.length?thumb(id,label,s[Math.min(3,s.length-1)].id):null},()=>null))
      return shelfCovers.get(key)
    }
    function ShelfFrom({film}){
      const [src,set]=useState(null)
      useEffect(()=>{let live=true;shelfCover(film).then(u=>{if(live)set(u)});return ()=>{live=false}},[film,!!rows])
      return src&&span('cb-shelf-src',h('img',{src,alt:'',draggable:false}))
    }
    const shelfX=()=>h('svg',{width:12,height:12,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:3,strokeLinecap:'round'},
      h('path',{d:'M6 6l12 12M18 6L6 18'}))
    // Hovering a tile plays its shot, without sound. shelf.media is the whole film the shot came from; its headers say where
    // the shot is, so the picture loops over just that stretch.
    const shelfSpans=new Map()
    function shelfSpan(id){
      if(!shelfSpans.has(id))shelfSpans.set(id,fetch(url('shelf.media',{id}),{headers:{Range:'bytes=0-1'}}).then(r=>{
        const n=k=>+r.headers.get('x-clapperboard-'+k)
        try{r.body?.cancel()}catch{}
        return r.ok&&n('fps')>0?{start:n('start')/n('fps'),end:(n('start')+n('frames'))/n('fps'),step:1/n('fps')}:null
      }).catch(()=>null))
      return shelfSpans.get(id)
    }
    function ShelfPlay({id}){
      const [span,set]=useState(null),v=useRef()
      useEffect(()=>{let live=true;shelfSpan(id).then(s=>{if(live)set(s)});return ()=>{live=false}},[id])
      useEffect(()=>{
        const el=v.current
        if(!el||!span)return
        el.muted=true;el.play?.().catch(()=>{})
        let cb=0
        const loop=()=>{
          if(el.currentTime>=span.end-span.step||el.currentTime<span.start-.05)el.currentTime=span.start
          if(el.requestVideoFrameCallback)cb=el.requestVideoFrameCallback(loop)
        }
        if(el.requestVideoFrameCallback)cb=el.requestVideoFrameCallback(loop);else el.addEventListener('timeupdate',loop)
        return ()=>{el.cancelVideoFrameCallback?.(cb);el.removeEventListener('timeupdate',loop);el.pause()}
      },[span])
      return span&&h('video',{ref:v,src:url('shelf.media',{id})+'#t='+span.start.toFixed(3),muted:true,playsInline:true,preload:'auto',
        'aria-hidden':true,onPlaying:e=>e.currentTarget.classList.add('on')})
    }
    // One tile: the shot's picture, where it came from, × on hover / focus / when picked, 用在这里 when picked.
    // Just taken off: the picture dimmed, 撤回 over it, a line along its foot running out in five seconds.
    function ShelfTile({it,sel,gone,shake,pick,use,off,undo,expire,can,lift}){
      const [held,hold]=useState(false),[hot,setHot]=useState(false)
      useEffect(()=>{
        if(!gone||!shelfStill())return
        const timer=setTimeout(expire,5000);return ()=>clearTimeout(timer)
      },[gone])
      const pic=h('img',{src:it.pending?it.src:url('shelf.thumb',{id:it.id}),alt:'',draggable:false,onError:e=>{e.target.style.opacity=0}})
      if(gone)return h('div',{className:'cb-shelf-tile gone'+(held?' held':''),'data-k':it.key||it.id,'data-id':it.id,
        onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false)},
        span('cb-shelf-pic',pic),btn(span('',t('撤销')),undo,'cb-shelf-takeback'),
        h('i',{className:'cb-shelf-life',onAnimationEnd:e=>{if(e.animationName==='cb-life')expire()}}))
      return h('div',{className:'cb-shelf-tile'+(sel?' sel':'')+(it.pending?' wait':'')+(shake?' shake':''),'data-k':it.key||it.id,'data-id':it.id,
          tabIndex:it.pending?-1:0,role:'button','aria-pressed':sel,'aria-label':it.caption||it.from?.title||t('收藏'),
          onClick:e=>{if(!e.target.closest('button')&&!shelfDragClick())pick(it)},
          onPointerDown:e=>lift(e,it),
          onPointerEnter:e=>{if(e.pointerType==='mouse'&&!e.buttons&&!it.pending)setHot(true)},onPointerLeave:()=>setHot(false),
          onKeyDown:e=>{
            if(e.target!==e.currentTarget||it.pending)return
            if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(it)}
            else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();off(it)}
          },
          onAnimationEnd:e=>{if(e.animationName==='cb-shelf-pop')e.currentTarget.classList.remove('pop')}},
        span('cb-shelf-pic',pic,hot&&h(ShelfPlay,{id:it.id})),it.from?.film&&h(ShelfFrom,{film:it.from.film}),
        !it.pending&&btn(shelfX(),e=>{e.stopPropagation();off(it)},'cb-shelf-x',{'aria-label':t('删除'),tabIndex:sel?0:-1}),
        sel&&can&&btn(span('',t('用在这里')),e=>{e.stopPropagation();use(it,e.currentTarget.closest('.cb-shelf-tile'))},'cb-shelf-use'))
    }
    // The tray. Narrow column: two tiles a row (slim: one), as tall as what is kept up to about two fifths of the column.
    // Cover wall: as many columns of 112 as fit. Newest first; more than fit scroll.
    let shelfFolded=(()=>{try{return localStorage.getItem('cb-shelf-fold')==='1'}catch{return false}})()
    function Shelf({film,lib}){
      const items=useShelf(),grid=useRef(),tray=useRef(),lifting=useShelfLifting()
      const [fold,setFold]=useState(shelfFolded),[sel,setSel]=useState(null),[gone,setGone]=useState(null),[shake,setShake]=useState(null)
      const list=items
      // Leaving the page with a tile still waiting to go: it goes now.
      useEffect(()=>shelfSendGone,[])
      useLayoutEffect(()=>{
        const el=grid.current
        if(!el)return
        const measure=()=>{
          // The column is open: the switch need not count any more.
          if(el.offsetWidth){const b=shelfRailBtn();if(b?.dataset.cbShelf)delete b.dataset.cbShelf}
        }
        measure()
        const ro=new ResizeObserver(measure);ro.observe(el)
        return ()=>ro.disconnect()
      },[!!(list.length||lifting||gone),fold])
      useLayoutEffect(()=>{if(lifting&&grid.current)grid.current.scrollTop=0},[lifting])
      // A press elsewhere or Esc lets go of the picked tile.
      useEffect(()=>{
        if(!sel)return
        const down=e=>{if(!e.target.closest?.('.cb-shelf-tile.sel'))setSel(null)}
        const key=e=>{if(e.key==='Escape')setSel(null)}
        document.addEventListener('pointerdown',down,true);document.addEventListener('keydown',key,true)
        return ()=>{document.removeEventListener('pointerdown',down,true);document.removeEventListener('keydown',key,true)}
      },[sel])
      if(!list.length&&!gone&&!lifting)return null
      const toggle=()=>{shelfFolded=!fold;setFold(!fold);try{localStorage.setItem('cb-shelf-fold',shelfFolded?'1':'0')}catch{}}
      const can=!!film&&!lib&&shelfHere.now?.film===film.id
      const jolt=id=>()=>{setShake(id);setTimeout(()=>setShake(s=>s===id?null:s),320)}
      const tiles=list.map(it=>h(ShelfTile,{key:it.key||it.id,it,sel:sel===it.id,gone:gone?.it.id===it.id,shake:shake===it.id,can,
        pick:x=>setSel(sel===x.id?null:x.id),use:(x,el)=>{setSel(null);shelfUse(x,el,jolt(x.id))},
        lift:(e,x)=>shelfDrag(e,x,e.currentTarget,jolt(x.id)),
        off:x=>{setSel(null);if(gone)shelfExpire(gone,setGone,jolt(gone.it.id));const g={it:x};shelfGone.now=g;setGone(g)},
        undo:()=>{if(shelfGone.now===gone)shelfGone.now=null;setGone(null)},expire:()=>shelfExpire(gone,setGone,jolt(gone.it.id))}))
      return h('section',{className:'cb-shelf cb-shelf-tray'+(fold?' fold':''),ref:tray},
        btn(group(span('',t('收藏')),icon('down')),toggle,'cb-shelf-head',{'aria-expanded':!fold}),
        !fold&&div('cb-shelf-well',h('div',{ref:grid,className:'cb-shelf-grid'},
          // An empty place is drawn only while a strip cell is up, first, where a new shot lands. Standing there all the
          // time, a row of them read as films with no picture and no name.
          lifting&&h('i',{key:'next',className:'cb-shelf-slot'}),tiles),h('i',{className:'cb-shelf-ring'})))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 /* As tall as what is kept, up to a share of the column. */
 .cb-shelf-tray{flex:0 1 auto;max-height:42%;min-height:0;display:flex;flex-direction:column;margin:2px 8px 0;animation:cb-shelf-grow 240ms var(--curve)}
 .cb-split-wall .cb-shelf-tray{max-height:46%}
 /* The slim films column: one tile a row, the rest by scrolling. */
 .cb-rail-slim .cb-shelf-tray{max-height:28%;margin:2px 4px 0}
 .cb-rail-slim .cb-shelf-tray.fold{flex:none}
 .cb-rail-slim .cb-shelf-grid{grid-template-columns:minmax(0,1fr);padding:4px}
 .cb-rail-slim .cb-shelf-head{padding:0 4px;font-weight:500}
 @keyframes cb-shelf-grow{from{opacity:0;transform:translateY(24px)}}
 .cb-rail .cb-shelf-head{align-self:flex-start;flex:none;gap:6px;height:44px;padding:0 12px 0 8px;border-radius:8px;font-size:13px;font-weight:600;color:var(--sub);background:transparent}
 .cb-rail .cb-shelf-head:hover{background-color:var(--raise);color:var(--ink)}
 .cb-shelf-head svg{width:14px;height:14px;color:var(--dim);transition:transform 240ms var(--curve)}
 .cb-shelf-tray.fold .cb-shelf-head svg{transform:rotate(-90deg)}
 .cb-shelf-well{flex:1;min-height:0;position:relative;display:flex;margin-bottom:8px;border-radius:12px;background:var(--well)}
 .cb-split-wall .cb-shelf-well{flex:0 1 auto}
 .cb-shelf-grid{flex:1;min-height:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:8px;align-content:start;
  border-radius:inherit;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}
 .cb-shelf-ring{position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 2px var(--accent);opacity:0;pointer-events:none;transition:opacity 140ms var(--curve)}
 .cb-cut-lifting .cb-shelf-ring{opacity:.45}
 .cb-shelf-tray.cb-shelf-over .cb-shelf-ring{opacity:1}
 .cb-split-wall .cb-shelf-grid{grid-template-columns:repeat(auto-fill,minmax(112px,1fr))}
 .cb-shelf-grid::-webkit-scrollbar{display:none}
 .cb-shelf-tile{position:relative;aspect-ratio:16/9;border-radius:4px;cursor:grab;touch-action:none;outline:none;-webkit-tap-highlight-color:transparent}
 .cb-shelf-pic{position:absolute;inset:0;border-radius:inherit;overflow:hidden;background:var(--raise);transition:opacity 140ms var(--curve)}
 .cb-shelf-pic img,.cb-shelf-pic video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;-webkit-user-drag:none}
 .cb-shelf-pic video{opacity:0;transition:opacity 140ms var(--curve)}
 .cb-shelf-pic video.on{opacity:1}
 .cb-shelf-pic::after{content:'';position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px var(--hair);pointer-events:none}
 .cb-shelf-tile:is(.sel,:focus-visible) .cb-shelf-pic::after{box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-shelf-src{position:absolute;left:5px;top:5px;width:18px;height:18px;border-radius:50%;overflow:hidden;z-index:1;pointer-events:none;
  box-shadow:0 0 0 1.5px rgba(242,242,240,.92),0 0 0 3px rgba(11,11,13,.55)}
 .cb-shelf-src img{display:block;width:100%;height:100%;object-fit:cover}
 .cb-shelf-slot{aspect-ratio:16/9;border-radius:4px;box-shadow:inset 0 0 0 1.5px var(--raise-2)}
 .cb-shelf-tray.cb-shelf-over .cb-shelf-slot{background:var(--tint)}
 .cb-head .cb-split-railbtn.cb-shelf{box-shadow:inset 0 0 0 2px var(--accent);transition:transform 140ms var(--curve)}
 .cb-head .cb-split-railbtn.cb-shelf-over{transform:scale(1.15);background:var(--tint);color:var(--ink)}
 .cb-rail .cb-shelf-x{position:absolute;right:-10px;top:-10px;width:44px;height:44px;padding:0;display:grid;place-items:center;z-index:2;
  opacity:0;pointer-events:none;background:transparent;transition:opacity 140ms var(--curve)}
 .cb-shelf-x svg{width:22px;height:22px;padding:5px;border-radius:50%;background:var(--raise-2);color:var(--ink);box-shadow:0 0 0 1px var(--hair),0 2px 6px rgba(0,0,0,.4)}
 .cb-shelf-tile:is(:hover,:focus-within,.sel) .cb-shelf-x{opacity:1;pointer-events:auto}
 .cb-shelf-tile.wait{cursor:default}
 .cb-shelf-tile.landing{opacity:0}
 .cb-shelf-tile.pop{animation:cb-shelf-pop 240ms var(--curve)}
 @keyframes cb-shelf-pop{from{opacity:0;transform:scale(.82)}}
 .cb-shelf-tile.shake{animation:cb-shelf-shake 300ms linear}
 @keyframes cb-shelf-shake{20%{transform:translateX(-5px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}
 .cb-rail :is(.cb-shelf-use,.cb-shelf-takeback){position:absolute;inset:0;margin:auto;width:max-content;height:44px;padding:0;z-index:3;background:transparent}
 .cb-rail .cb-shelf-use{animation:cb-shelf-use 200ms var(--curve)}
 @keyframes cb-shelf-use{from{opacity:0;transform:scale(.8)}}
 .cb-rail :is(.cb-shelf-use,.cb-shelf-takeback):hover{background-color:transparent}
 :is(.cb-shelf-use,.cb-shelf-takeback) span{display:block;height:32px;padding:0 12px;border-radius:999px;font-size:13px;line-height:32px;font-weight:600;white-space:nowrap}
 .cb-shelf-use span{background:var(--ink);color:var(--stage);box-shadow:0 4px 12px rgba(0,0,0,.4)}
 .cb-shelf-takeback span{background:var(--raise-2);color:var(--ink)}
 .cb-shelf-tile.gone{cursor:default}
 .cb-shelf-tile.gone .cb-shelf-pic{opacity:.32}
 .cb-shelf-life{position:absolute;left:6px;right:6px;bottom:3px;height:2px;border-radius:1px;background:var(--sub);opacity:.8;transform-origin:left;
  animation:cb-life 5s linear forwards;pointer-events:none}
 .cb-shelf-tile.held .cb-shelf-life{animation-play-state:paused}
 .cb-shelf-ghost{position:absolute;z-index:70;pointer-events:none;transform-origin:0 0;border-radius:4px;overflow:hidden;background:#222;
  box-shadow:0 0 0 1px rgba(255,255,255,.14),0 10px 24px rgba(0,0,0,.5)}
 .cb-shelf-ghost img{display:block;width:100%;height:100%;object-fit:cover}
 .cb-head .cb-split-railbtn{position:relative}
 .cb-split-railbtn[data-cb-shelf]::after{content:attr(data-cb-shelf);position:absolute;right:0;top:0;min-width:18px;height:18px;padding:0 4px;border-radius:8px;
  background:var(--raise-2);color:var(--ink);font-size:13px;line-height:18px;font-weight:700;text-align:center;font-variant-numeric:tabular-nums;animation:cb-pop 200ms var(--curve)}
}
`)
    // ------------------------------------------------------------------ out of the shelf by dragging (task AI)
    // A tile pressed and moved 5px is picked up: its picture follows the pointer and the tile dims where it waits. Over the
    // strip the strip says where it would go and draws the line (cbCutDropIndex); let go there and it goes in (cbCutInsert)
    // and the picture flies into the gap. Let go anywhere else, or Esc, and it flies back. A cut of another frame rate does
    // not take it: no line, and let go on the strip it flies back and the tile shakes. Both names belong to the strip's
    // reordering (another part); without them the tile can be carried and flown back, nothing more.
    let shelfDragged=false
    // The click that ends a drag is not a press on the tile.
    function shelfDragClick(){const was=shelfDragged;shelfDragged=false;return was}
    function shelfDrag(e,it,tile,shake){
      if(e.button||it.pending||!tile||e.target.closest('button'))return
      const x0=e.clientX,y0=e.clientY,pid=e.pointerId,src=url('shelf.thumb',{id:it.id})
      const fits=()=>{const here=shelfHere.now;return !it.fps||!here?.fps||Math.abs(it.fps-here.fps)<1e-3}
      const can=typeof cbCutDropIndex==='function'
      let ghost=null,shell=null,box=null,w=0,index=-1
      shelfDragged=false
      function place(x,y){ghost.style.transform=`translate(${x-box.left-w/2}px,${y-box.top-w*9/32}px) scale(1.04)`}
      function lift(x,y){
        shell=shelfShell()
        if(!shell)return false
        box=shell.getBoundingClientRect()
        w=Math.max(112,tile.getBoundingClientRect().width)
        ghost=document.createElement('div')
        ghost.className='cb-shelf-ghost cb-shelf-carry'
        const img=document.createElement('img');img.src=src;img.alt='';ghost.append(img)
        Object.assign(ghost.style,{left:'0px',top:'0px',width:w+'px',height:w*9/16+'px'})
        shell.append(ghost)
        tile.classList.add('lifted')
        shell.classList.add('cb-shelf-lifting')
        place(x,y)
        return true
      }
      function move(ev){
        if(ev.pointerId!==pid)return
        if(!ghost){
          if(Math.hypot(ev.clientX-x0,ev.clientY-y0)<=5||!lift(ev.clientX,ev.clientY))return
        }
        place(ev.clientX,ev.clientY)
        if(can&&fits()){try{index=cbCutDropIndex(ev.clientX,ev.clientY)}catch{index=-1}}
      }
      function stop(){
        tile.removeEventListener('pointermove',move);tile.removeEventListener('pointerup',up);tile.removeEventListener('pointercancel',cancel)
        document.removeEventListener('keydown',key,true)
        try{tile.releasePointerCapture(pid)}catch{}
      }
      function finish(ev,dropped){
        stop()
        if(!ghost)return
        shelfDragged=!!ev
        const from=ghost.getBoundingClientRect()
        ghost.remove();tile.classList.remove('lifted');shell.classList.remove('cb-shelf-lifting')
        // Let go: cbCutInsert first (on the strip, fitting), then cbCutDropIndex(null) to end the drag either way.
        const over=dropped&&fits()&&index>=0&&typeof cbCutInsert==='function'
        let put=null
        if(over)try{put=cbCutInsert({shelf:it.id,frames:it.frames,thumb:src},index)}catch{put=false}
        if(can)try{cbCutDropIndex(null)}catch{}
        const back=jolt=>shelfFly(src,from,tile.getBoundingClientRect(),{back:true,done:jolt?shake:undefined})
        if(!dropped)return back(false)
        if(!fits()){
          const onStrip=!!document.elementFromPoint(ev.clientX,ev.clientY)?.closest('.cb-film')
          return back(onStrip)
        }
        if(over){
          if(put===false)return back(true)
          shelfFly(src,from,shelfGap(index)||from,{fade:true})
          Promise.resolve(put).then(ok=>{if(ok===false)shake()},()=>shake())
          return
        }
        back(false)
      }
      const up=ev=>{if(ev.pointerId===pid)finish(ev,true)}
      const cancel=ev=>{if(ev.pointerId===pid)finish(null,false)}
      const key=ev=>{if(ev.key==='Escape'&&ghost){ev.stopPropagation();finish(null,false)}}
      try{tile.setPointerCapture(pid)}catch{}
      tile.addEventListener('pointermove',move);tile.addEventListener('pointerup',up);tile.addEventListener('pointercancel',cancel)
      document.addEventListener('keydown',key,true)
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-shelf-ghost.cb-shelf-carry{z-index:80;transition:none}
 .cb-shelf-tile.lifted{opacity:.35}
 .cb-shelf-lifting,.cb-shelf-lifting *{cursor:grabbing!important;user-select:none!important}
}
`)
    // ------------------------------------------------------------------ 模型: what the director can make with, and the keys
    // The director draws and films through other companies' models; on a new machine there is no key for any of them and
    // nothing on screen said so. GET models (CONTRACT §7) is read in one place here and shown in three: the dot on the
    // rail's 模型, the 「准备好了吗」 list of the first screen (17-guide.js) and the panel below.
    // A key's value goes from its input to the host once and is gone: the input is not a controlled one (no React
    // state holds the value), it is emptied the moment the host has answered, and nothing here logs or stores it.
    // <pure:models>
    // The tools no film can be made without (host/models.js counts the same three as missing in its summary).
    const MODELS_TOOLS_MUST=['uv','ffmpeg','text']
    // Answers of 测一下 that are not a verdict on the key (no free check, no network): said quietly, the key is not marked bad.
    const MODELS_SOFT=['这家不提供免费检查，暂时不能确认密钥能不能用。','没连上，请检查网络后再试。','对方暂时没法确认，请稍后再试。','出图：暂时无法确认。']
    // The answer as rows: what he cannot do without first (abilities in the host's order, then the tools), the rest after.
    // Without uv the host cannot check anything and answers every ability as missing: those are `unknown` here, and uv
    // is the one thing lacking. `lack` counts the rows he must have that are missing; `ready` never says more than the host.
    function modelsChecklist(data){
      if(!data||!Array.isArray(data.abilities))return null
      const local=data.local||[],uv=local.find(l=>l.id==='uv')
      const blind=!!uv&&!uv.ok&&!local.some(l=>l.id!=='uv')
      const rows=[...data.abilities.map(a=>{
        const state=blind?'unknown':['ok','partial','denied'].includes(a.state)?a.state:'missing'
        // switchTo (fx-route): this machine's own config sends the ability to a service that cannot be used now, and another can.
        // gaps: each route this machine was told to take, with the step it lacks (「密钥已经有了，还差网关地址」).
        return {kind:'ability',id:a.id,name:a.name,must:!!a.must,via:a.via||null,state,say:state==='missing'||state==='denied'?a.lacking||'':'',
          gaps:state==='missing'&&Array.isArray(a.gaps)?a.gaps:[],
          to:state==='missing'&&a.switchTo?.adapter?{adapter:a.switchTo.adapter,name:a.switchTo.name||'',...(a.switchTo.here&&{here:true})}:null}
      }),...local.map(l=>({kind:'tool',id:l.id,name:l.name,must:MODELS_TOOLS_MUST.includes(l.id),via:null,state:l.ok?'ok':'missing',say:l.ok?'':l.say||''}))]
      const must=rows.filter(r=>r.must),more=rows.filter(r=>!r.must)
      const lack=must.filter(r=>r.state==='missing'||r.state==='denied').length
      // unsupported: the host's one sentence when this build cannot run on this machine at all (never ready then).
      const unsupported=typeof data.unsupported==='string'?data.unsupported:''
      // doubt: a key is there, but the service a must-have goes through refused it (hard) or could not be asked. No tick then.
      const firm=(data.providers||[]).filter(p=>p.tested&&!p.tested.ok&&must.some(r=>r.kind==='ability'&&r.via===p.id))
      const no=firm.find(p=>!MODELS_SOFT.includes(p.tested.say)),doubt=firm.length?{name:(no||firm[0]).name,hard:!!no}:null
      return {blind,must,more,lack,unsupported,doubt,ready:data.ready===true&&lack===0&&!unsupported}
    }
    // The steps he takes right here, in the row of the service (an address, a key for it): those get 「去填」.
    const MODELS_FILL=['gateway','gateway_key','key_new','key_part','key_bad']
    // What still stands between him and a film, as the steps he takes: one key to fill (every ability he must have that
    // is simply missing: one key gives them), each step of its own (an address, a computer that is off: the
    // abilities that wait for the same one together), each ability that only needs sending to another service (one
    // press), each ability a key was refused for, each tool he has to install.
    // The names in these steps are exactly the rows counted in `lack`.
    function modelsNeeds(list){
      if(!list)return []
      const lacking=list.must.filter(r=>r.state==='missing'||r.state==='denied')
      const away=lacking.filter(r=>r.kind==='ability'&&r.state==='missing'),turn=away.filter(r=>r.to)
      const step=r=>!r.to&&r.gaps.length>0&&r.gaps[0].step!=='key',gone=away.filter(r=>!r.to&&!step(r))
      const stuck=[...new Set(away.filter(step).map(r=>r.say))].map(say=>away.filter(r=>step(r)&&r.say===say))
      return [...stuck.map(rs=>({kind:'step',ids:rs.map(r=>r.id),names:rs.map(r=>r.name),say:rs[0].say,via:rs[0].gaps[0].provider||null,gaps:rs[0].gaps,fill:MODELS_FILL.includes(rs[0].gaps[0].step)})),
        ...(gone.length?[{kind:'key',ids:gone.map(r=>r.id),names:gone.map(r=>r.name),say:'',via:gone.flatMap(r=>r.gaps)[0]?.provider||null}]:[]),
        ...turn.map(r=>({kind:'route',ids:[r.id],names:[r.name],say:r.say,via:null,to:r.to,gaps:r.gaps})),
        ...lacking.filter(r=>r.state==='denied').map(r=>({kind:'denied',ids:[r.id],names:[r.name],say:r.say,via:r.via})),
        ...lacking.filter(r=>r.kind==='tool').map(r=>({kind:'tool',ids:[r.id],names:[r.name],say:r.say,via:null}))]
    }
    // The one service he has to open now: the one whose key was refused; else the one that waits for its address; else the one this machine is told to use; else
    // the one a single key of which gives the most of what is missing (the host's order on a tie). null: nothing to fill
    // (all there, or what is missing is not filled here).
    function modelsFocus(data,list){
      const needs=modelsNeeds(list),all=data?.providers||[],firms=all.filter(p=>!p.blocked)
      const denied=needs.find(n=>n.kind==='denied'&&firms.some(p=>p.id===n.via))
      if(denied)return denied.via
      const step=needs.find(n=>n.fill&&all.some(p=>p.id===n.via))
      if(step)return step.via
      const key=needs.find(n=>n.kind==='key')
      if(!key)return null
      if(firms.some(p=>p.id===key.via))return key.via
      const gives=p=>key.ids.filter(id=>(p.gives||[]).includes(id)).length
      const best=firms.reduce((top,p)=>gives(p)>(top?gives(top):0)?p:top,null)
      return best?best.id:null
    }
    // What went wrong, in his words. The codes are the host's (CONTRACT §7).
    function modelsSay(code){
      return ({
        bad_value:'这不像一把密钥：要完整的一行，中间不能有换行。请重新粘贴。',
        no_key:'这一家还没有密钥，先填一把再测。',
        no_endpoint:'先填网关地址，再填密钥。',
        gateway_https:'只收 https 开头的地址。',
        gateway_path:'只填到域名为止，后面的部分去掉。',
        gateway_bad:'这不像一个网关地址，请重新粘贴。例子：https://gateway.example.com',
        gateway_private:'这个地址在内网，或者网上查不到，不能用。看看有没有打错。',
        gateway_lost:'查不到这个地址。看看有没有打错，网络通不通。',
        gateway_env:'启动应用时已经定好了地址，这里不能改。',
        gateway_moved:'网关地址刚在别处换过，这把没有存。看清上面的新地址，再填它的密钥。',
        uv_missing:'这台电脑还没装 uv，现在测不了。装法在下面「这台电脑上的工具」里。',
        bad_var:'这一项现在存不了，刷新页面后再试。',
        no_provider:'没找到这一家，刷新页面后再试。',
        route_changed:'这台电脑的配置刚变过，已经重新查了一遍。',
        bad_route:'现在改不了，刷新页面后再试。',
        route_failed:'没改成，过一会儿再试。'
      })[code]||'没成功，过一会儿再试。'
    }
    // </pure:models>
    for(const [key,value] of Object.entries({
      [modelsSay('no_endpoint')]:'Add the gateway address first, then the key.',
      [modelsSay('gateway_https')]:'Only addresses that start with https are taken.',
      [modelsSay('gateway_path')]:'Stop at the domain: leave out what comes after it.',
      [modelsSay('gateway_bad')]:'This does not look like a gateway address. Paste it again. Example: https://gateway.example.com',
      [modelsSay('gateway_private')]:'This address is on a private network or cannot be found, so it cannot be used. Check the spelling.',
      [modelsSay('gateway_lost')]:'This address was not found. Check the spelling and the network.',
      [modelsSay('gateway_env')]:'The address was set when the app started. It cannot be changed here.',
      [modelsSay('gateway_moved')]:'The gateway address was just changed elsewhere, so this key was not saved. Check the new address above, then add its key.',
      '网关地址':'Gateway address','把网关地址粘贴到这里':'Paste the gateway address here','正在查':'Checking','换一个':'Change',
      '密钥会发到这个地址':'Your keys will be sent to this address','原来的密钥不会发过去，要另填一把。':'The keys you have will not be sent there: add a new one.',
      '确认，就用它':'Yes, use it','删掉这个地址？':'Remove this address?','网关地址不能用':'Gateway address not valid',
      '启动应用时就设好了，以它为准，这里不能换。':'Set when the app started. That one counts and cannot be changed here.',
      '启动应用时设的网关地址不能用，以它为准，所以这里填不了。改好或去掉 MOPASS_BASE_URL，再重开应用。':'The gateway address set when the app started is not valid. That one counts, so none can be added here. Correct or remove MOPASS_BASE_URL, then reopen the app.',
      '网关地址换过，原来的密钥不会自动发给新地址。在这里重新填一把。':'The gateway address has changed. The keys you had are not sent to the new one, so add a key for it here.',
      '还差网关地址':'Gateway address needed','已连接':'Connected',
      '已读取模型列表，未验证生成功能。':'Model list received. Generation access has not been verified.',
      '把密钥发给网关查一次模型列表，不生成':'Sends the key to the gateway once to read its model list; nothing is generated',
      '保存时会发给 {p} 查一次模型列表，不生成。只填它的密钥。':'Saving sends it to {p} once to read its model list; nothing is generated. Only enter a key for this gateway.',
      '保存时会发给 {p} 查一次能不能用，不生成，不花钱。':'Saving sends it to {p} once to check that it works; nothing is generated or charged.',
      '保存时只存在这台电脑上，不会发出去。':'Saving only keeps it on this computer; it is not sent anywhere.',
      '密钥原样存在这台电脑上，没有加密；存好后不再显示，也不会写进给导演的话。点「测一下」和每次生成时，会发给这家服务商；生成可能产生费用。':'Keys are stored on this computer as they are, not encrypted. Once saved a key is never shown again and never written into what the director is told. Test and every generation send it to this service; generating may cost money.',
      '密钥原样存在这台电脑上，没有加密；存好后不再显示，也不会写进给导演的话。每次生成时会发给这家服务商，可能产生费用。':'Keys are stored on this computer as they are, not encrypted. Once saved a key is never shown again and never written into what the director is told. Every generation sends it to this service and may cost money.',
      '存好地址，下一步填密钥，密钥只会发给这个域名。':'Save the address, then add the key. The key is only sent to this domain.',
      '每样有一家能用就够；不配，导演做不了这些，看片、圈注和拼片段照常能用。':'One service for each is enough; without it the director cannot make these, but watching, marking and combining clips still work.'
    })){zh[key]=key;en[key]=value}
    const modelsWords={'可以出片了':'Ready to make films','都填好了，还没确认能不能用':'All filled in, not confirmed to work yet','{p} 的密钥没通过，先换一把':'{p} did not accept the key. Replace it first','要 AI 导演出画面，还差 1 样':'The AI director still needs 1 thing','要 AI 导演出画面，还差 {n} 样':'The AI director still needs {n} things',
      // The services by name: the host sends them as the catalog has them (skill/scripts/capabilities.json).
      '火山方舟':'Volcengine Ark','MiniMax 官方':'MiniMax','可灵 Kling':'Kling','系统 TTS':'System voice',
      // Which step is missing, and how to take it: 「gaps」 of the same file, word for word.
      '{p} 的密钥已经有了，还差网关地址':'The {p} key is there; only the gateway address is missing','在板子的「模型」里填上网关地址，填好马上能用':'Add the gateway address in Models; it works right away',
      '启动应用时给 {p} 设的网关地址不能用':'The gateway address set for {p} when the app started is not valid','改好或去掉启动环境里的 MOPASS_BASE_URL，再重开应用':'Correct or remove MOPASS_BASE_URL in the environment that starts the app, then reopen it',
      '{p} 换了网关地址，原来的密钥不会发过去，还差新地址的密钥':'{p} has a new gateway address; the old key is not sent there, so a key for the new one is needed','在板子的「模型」里填上新地址的密钥，只改密钥文件不管用':'Add the key for the new address in Models; changing the key file is not enough',
      '{h} 上的 {p} 没有及时回答':'{p} on {h} did not answer in time','过一会儿再查一次':'Check again in a moment',
      '{h} 现在连不上，不知道那边的 {p} 能不能用':'{h} cannot be reached now, so whether {p} works there is not known','让 {h} 开机并连上网，再查一次':'Turn on {h}, connect it to the network, then check again',
      '{h} 上的 {p} 没有在运行':'{p} is not running on {h}','在 {h} 上打开它，再查一次':'Open it on {h}, then check again',
      '{h} 上的 {p} 还没登录':'{p} on {h} is not signed in','在 {h} 上登录一次，再查一次':'Sign in on {h}, then check again',
      '{p} 的密钥只填了一部分，还差 {need}':'Only part of the {p} key is there; still missing: {need}','把剩下的那把也填上':'Add the other one too',
      '配置里没写怎么连 {h}，用不了那边的 {p}':'The setup does not say how to reach {h}, so {p} there cannot be used','在配置里补上 {h} 的连接方式（hosts.{h}.run）':'Add how to reach {h} to the setup (hosts.{h}.run)',
      '{p} 还缺文件 {need}':'{p} is missing a file: {need}','把缺的文件放回原处，再查一次':'Put the file back, then check again',
      '{h} 上没找到 {p}':'{p} was not found on {h}','在 {h} 上装好它，再查一次':'Install it on {h}, then check again',
      '{p} 的密钥没通过':'The {p} key was not accepted','换一把能用的密钥':'Use a key that works',
      '{p} 还没填密钥':'{p} has no key yet','在板子的「模型」里填上它的密钥':'Add its key in Models',
      '{p} 还差网关地址和密钥':'{p} still needs a gateway address and a key','在板子的「模型」里先填网关地址，再填密钥':'Add the gateway address in Models first, then the key',
      '{p} 还没接上，导演用不了':'{p} is not connected yet, so the director cannot use it','换一家能直接用的':'Choose a service that works now',
      '配置里写的 {p} 不认识，或做不了这件事':'{p} in the setup is unknown or cannot do this','在配置里换成认识的一家':'Name a known service in the setup',
      '这台电脑':'this computer','可以改用 {name}':'You can use {name} instead','这台电脑上的 {p}':'{p} on this computer','。':'. ',
      '去填':'Fill it in','现在指定的那家用不了，换一家就行。':'The service set for this cannot be used now. Another one can.','{a}还没配，不影响出片。':'{a} not set up yet. Films still work without.'}
    Object.assign(en,modelsWords)
    Object.assign(zh,Object.fromEntries(Object.keys(modelsWords).map(k=>[k,k])))
    // The host's own sentences (names, what is lacking, how to install) come in Chinese; the ones in the English table
    // are translated, any other is shown as it came.
    const modelsWord=s=>s&&Object.hasOwn(en,s)?t(s):s
    // The ones about a missing step have names in them, so they come as a bare sentence (「{p} 的密钥已经有了，还差网关地址」)
    // and the names. In Chinese this gives exactly what the host tells the director (`lacking`).
    const modelsLines=list=>list.map(s=>s+t('。')).join('').trim()
    const modelsStep=(s,g)=>modelsTidy(modelsWord(s).replaceAll('{p}',modelsWord(g.name)).replaceAll('{h}',g.host||t('这台电脑')).replaceAll('{need}',g.need||''))
    // here: the other one is the same service on this computer (the one that fails is on another).
    const modelsTo=to=>to.here?t('这台电脑上的 {p}').replace('{p}',modelsWord(to.name)):modelsWord(to.name)
    const modelsTidy=s=>s.replace(/([\u3400-\u9fff]) (?=[\u3400-\u9fff])/g,'$1')
    function modelsWhy({say,gaps,to},fix){
      if(!gaps?.length)return modelsWord(say)
      return modelsLines([...gaps.map(g=>modelsStep(g.say,g)),...(fix?[modelsStep(gaps[0].fix,gaps[0])]:to?[modelsTidy(t('可以改用 {name}').replace('{name}',modelsTo(to)))]:[])])
    }
    function modelsWhere(s){
      const m=/^去 (\S+) 申请密钥。$/.exec(s||'')
      if(!m)return modelsWord(s)
      const [a,b]=t('去 {u} 申请密钥。').split('{u}')
      return group(a,h('a',{href:m[1],target:'_blank',rel:'noreferrer noopener',className:'cb-models-link'},m[1].replace(/^https?:\/\//,'')),b)
    }
    const modelsHub={data:undefined,error:null,busy:null,subs:new Set()}
    function modelsPut(data,error){
      modelsHub.data=data;modelsHub.error=error||null
      modelsHub.subs.forEach(fn=>fn())
    }
    function modelsLoad(){
      if(!modelsHub.busy)modelsHub.busy=request('models').then(d=>modelsPut(d),e=>modelsPut(modelsHub.data,e)).finally(()=>{modelsHub.busy=null})
      return modelsHub.busy
    }
    function useModels(){
      const [,refresh]=React.useReducer(n=>n+1,0)
      useEffect(()=>{
        modelsHub.subs.add(refresh)
        if(modelsHub.data===undefined&&!modelsHub.error)modelsLoad()
        return ()=>{modelsHub.subs.delete(refresh)}
      },[])
      return {data:modelsHub.data,error:modelsHub.error,list:modelsChecklist(modelsHub.data)}
    }
    // 测一下 can take most of a minute (the host asks the company). It is asked with its own fetch so 「不等了」 can let go.
    async function modelsTest(provider,signal){
      const r=await fetch(url('models.test'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({provider}),signal})
      const data=await r.json()
      if(!r.ok||data?.error)throw Object.assign(new Error(data?.error||r.status),{code:data?.error})
      return data
    }
    const MODELS_STATE={partial:'部分',denied:'被拒',missing:'还没有',unknown:'还查不了'}
    const modelsMark=state=>h('i',{className:'cb-models-mark '+state,'aria-hidden':true},
      state==='denied'?'!':state==='ok'&&h('svg',{viewBox:'0 0 24 24',width:14,height:14,fill:'none',stroke:'currentColor',strokeWidth:3,strokeLinecap:'round',strokeLinejoin:'round'},h('path',{d:paths.check})))
    // The sentence the host gives for a refused key points at 「模型」; inside the panel that is 「下面」.
    const modelsHere=say=>say.replace('或在「模型」里另填','或在下面另填').replace(' in Models.',' below.')
    // The one line that answers for this machine, here and on the rail's 模型. What is lacking is said in the words of
    // 怎么用 and the start box: directorLacks (17-guide.js) is the only place that sentence is written.
    function modelsTitle(list){
      if(list.ready&&list.doubt)return list.doubt.hard?t('{p} 的密钥没通过，先换一把').replace('{p}',modelsWord(list.doubt.name)):t('都填好了，还没确认能不能用')
      return list.unsupported?t('这台电脑用不了'):list.ready?t('可以出片了'):directorLacks(list)
    }
    const modelsSure=list=>!list.doubt?'ok':list.doubt.hard?'denied':'missing'
    // The panel's own title only counts: each thing has its name on a row right under it.
    function modelsHead(list){
      const n=modelsNeeds(list).flatMap(x=>x.names).length
      return list.ready||list.unsupported||!n?modelsTitle(list):n===1?t('要 AI 导演出画面，还差 1 样'):t('要 AI 导演出画面，还差 {n} 样').replace('{n}',n)
    }
    const modelsNames=list=>modelsNeeds(list).flatMap(n=>n.names).map(modelsWord).join(t('、'))
    // One row of the full list (on demand): its mark and its name. The state is the mark; a word only where the mark
    // cannot tell (partly, refused, missing and he needs it). What the lack of an optional one costs is said quietly.
    function ModelsRow({row,via}){
      const spare=row.state==='missing'&&!row.must,word=!spare&&MODELS_STATE[row.state]
      return div('cb-models-row '+row.state+(spare?' spare':''),modelsMark(row.state),h('span',{className:'cb-models-name',title:via?t('走 {p}').replace('{p}',via):undefined},modelsWord(row.name)),
        span('cb-models-state',row.state==='ok'?h('span',{className:'cb-sr'},t('有了')):word?t(word):''),
        row.say&&row.state!=='denied'&&span('cb-models-say',modelsWhy(row)))
    }
    // 「改用 Mopass」: one press sends the ability to the service that works (POST models.route, fx-route).
    function ModelsSwitch({need,first}){
      const [busy,work]=useState(false),[issue,fail]=useState('')
      async function go(){
        if(busy)return
        work(true);fail('')
        try{modelsPut(await post('models.route',{cap:need.ids[0],adapter:need.to.adapter}))}
        catch(e){if(e.code==='route_changed')await modelsLoad();fail(modelsSay(e.code))}
        work(false)
      }
      return group(btn(modelsTidy(t('改用 {name}').replace('{name}',modelsTo(need.to))),go,'cb-models-act'+(first?' cb-models-go':''),{disabled:busy}),issue&&h('span',{className:'cb-models-issue',role:'alert'},t(issue)))
    }
    // The top of the panel: the answer in one line, then each thing still lacking by its name, a few words, and the one
    // press that settles it. The first of those presses is the panel's one solid button; once a key is being typed that is
    // 保存 instead (the style below).
    function ModelsVerdict({list,focus,fill}){
      const needs=modelsNeeds(list),act=needs.find(n=>n.kind==='route'||n.fill||n.kind==='key'&&focus)
      if(list.unsupported)return h('div',{className:'cb-models-verdict ask',role:'status'},modelsMark('denied'),div('cb-models-needs',h('h3',null,modelsTitle(list)),h('p',null,modelsWord(list.unsupported))))
      if(list.ready){
        const spare=list.more.filter(r=>r.kind==='ability'&&r.state==='missing').map(r=>modelsWord(r.name))
        return h('div',{className:'cb-models-verdict '+(list.doubt?.hard?'ask':'ok'),role:'status'},modelsMark(modelsSure(list)),div('cb-models-needs',h('h3',null,modelsTitle(list)),
          spare.length>0&&h('p',null,t('{a}还没配，不影响出片。').replace('{a}',spare.join(t('、'))))))
      }
      return h('div',{className:'cb-models-verdict ask',role:'status'},modelsMark('denied'),div('cb-models-needs',h('h3',null,modelsHead(list)),
        // Whether one is enough and what it is like without: said only when no tool is missing (combining clips needs those).
        needs.length>0&&!needs.some(n=>n.kind==='tool')&&h('p',null,t('每样有一家能用就够；不配，导演做不了这些，看片、圈注和拼片段照常能用。')),
        needs.length?needs.map(n=>h('div',{className:'cb-models-need',key:n.ids.join()},h('p',null,h('b',null,n.names.map(modelsWord).join(t('、'))),
          n.kind==='key'?t('在下面填一把密钥，导演才做得出画面。'):n.kind==='denied'?modelsHere(modelsWord(n.say)):n.kind==='step'?modelsWhy(n,!n.fill):n.kind==='route'?n.gaps.length?modelsWhy({gaps:n.gaps}):t('现在指定的那家用不了，换一家就行。'):modelsWord(n.say),
          n.kind==='tool'&&list.blind&&span('cb-models-aside',t('装好之前查不了哪些能做；密钥可以先填。'))),
          n.kind==='route'&&h(ModelsSwitch,{need:n,first:n===act}),
          (n.fill||n.kind==='key'&&focus)&&btn(t('去填'),()=>fill(n.fill?n.via:focus),'cb-models-act'+(n===act?' cb-models-go':'')))):
          div('cb-models-need',btn(t('再查一次'),()=>{modelsPut(undefined);modelsLoad()},'cb-models-act'))))
    }
    // `more`: one more quiet action on the row of a key that is there (测一下).
    // `tells`: what pressing 保存 does with the key, under the field, so he has read it before he presses.
    function ModelsKey({k,host,sole,tells,afterSave,more,removeOnly}){
      const [mode,set]=useState(''),[busy,work]=useState(false),[issue,fail]=useState(''),field=useRef()
      const fixed=k.from==='env'||k.from==='file',open=!fixed&&(!k.set||mode==='edit')
      async function send(value){
        if(busy)return
        work(true);fail('')
        try{
          modelsPut(await post('models.key',{var:k.var,value,...(host&&{host})}))
          set('')
          if(value)afterSave()
        }catch(e){fail(modelsSay(e.code));if(e.code==='gateway_moved')modelsLoad()}
        // Whatever the host said, the value does not stay on the page.
        if(field.current)field.current.value=''
        work(false)
      }
      function save(){
        const value=field.current?.value||''
        if(!value.trim()){field.current?.focus();return}
        send(value)
      }
      // The one key of a service needs no name of its own (the row above is its name); a key for one thing has one.
      const title=k.var==='MOPASS_IMAGE_AUTH'?t('出图专用密钥'):k.var==='MOPASS_VIDEO_AUTH'?t('视频专用密钥'):sole?'':k.var
      return h('div',{className:'cb-models-key',title:k.var},title&&span('cb-models-keyname',title),
        k.held&&open&&h('span',{className:'cb-models-held'},t('网关地址换过，原来的密钥不会自动发给新地址。在这里重新填一把。')),
        fixed?group(span('cb-models-had dim',t('不是在这里填的，这里不能换、不能删。')),span('cb-grow'),more):
        open&&!removeOnly?group(
          h('input',{ref:field,type:'password',className:'cb-models-input',autoComplete:'off',spellCheck:false,autoCapitalize:'off',autoCorrect:'off','data-1p-ignore':true,'data-lpignore':'true',
            autoFocus:mode==='edit','aria-label':t('密钥')+' '+k.var,placeholder:t('把密钥粘贴到这里'),disabled:busy,
            // Esc: out of 换一把; else it empties a field with something in it; on an empty field it is the panel's (closes it).
            onKeyDown:e=>{
              if(e.key!=='Escape'){e.stopPropagation();if(e.key==='Enter')save();return}
              if(mode==='edit'){e.stopPropagation();e.target.value='';set('')}
              else if(e.target.value){e.stopPropagation();e.target.value=''}
            }}),
          btn(t(busy?'正在存':'保存'),save,'cb-models-act cb-models-save',{disabled:busy}),
          mode==='edit'&&btn(t('取消'),()=>{if(field.current)field.current.value='';set('');fail('')},'cb-models-act',{disabled:busy}),
          tells&&span('cb-models-tells',tells)):
        mode==='del'?group(span('cb-models-had',t('删掉这把密钥？')),span('cb-grow'),
          btn(t(busy?'正在删':'删掉'),()=>send(''),'cb-models-act cb-models-danger',{disabled:busy}),btn(t('不删'),()=>set(''),'cb-models-act',{disabled:busy})):
        group(span('cb-models-had',t('已填')+(k.at?' · '+stamp(k.at):'')),span('cb-grow'),more,
          !removeOnly&&btn(t('换一把'),()=>{fail('');set('edit')},'cb-models-act'),btn(t('删掉'),()=>{fail('');set('del')},'cb-models-act')),
        issue&&h('span',{className:'cb-models-issue',role:'alert'},modelsWord(issue)))
    }
    // The gateway's address: Mopass is the one service that has one. It decides where his keys go, so an address he gives is
    // said back by its domain, and only his 确认 saves it (the host takes none without). `after`: it stands, ask it.
    // `next`: there is no key yet, so it says where that goes: a key field he cannot use yet is not shown.
    function ModelsGateway({g,next,after}){
      const [mode,set]=useState(''),[busy,work]=useState(false),[issue,fail]=useState(''),[ask,sure]=useState(null),field=useRef(),box=useRef()
      const open=!g.from||mode==='edit'
      useEffect(()=>{if(ask)box.current?.focus()},[ask])
      async function send(value,confirm){
        if(busy)return
        work(true);fail('')
        try{
          const d=await post('models.gateway',{value,...(confirm&&{confirm})})
          if(d.ask)sure({...d.ask,value})
          else{sure(null);set('');modelsPut(d);if(value)after(d)}
        }catch(e){sure(null);fail(modelsSay(e.code));if(e.code==='gateway_env')modelsLoad()}
        work(false)
      }
      // Not taken: he is back in the field, with what he typed.
      useEffect(()=>{if(issue)field.current?.focus()},[issue])
      function save(){
        const value=field.current?.value||''
        if(!value.trim()){field.current?.focus();return}
        send(value)
      }
      const quit=()=>{sure(null);set('');fail('')}
      return h('div',{className:'cb-models-key cb-models-gate'},span('cb-models-keyname',t('网关地址')),
        g.from==='env'?h('span',{className:'cb-models-had'},g.host&&h('b',null,g.host),h('small',null,t(g.host?'启动应用时就设好了，以它为准，这里不能换。':'启动应用时设的网关地址不能用，以它为准，所以这里填不了。改好或去掉 MOPASS_BASE_URL，再重开应用。'))):
        ask?h('div',{ref:box,className:'cb-models-sure',tabIndex:-1,role:'group','aria-label':t('密钥会发到这个地址')+' '+ask.host,onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();quit()}}},
          h('p',null,t('密钥会发到这个地址'),h('b',null,ask.host),ask.holds&&h('small',null,t('原来的密钥不会发过去，要另填一把。'))),
          btn(t(busy?'正在存':'确认，就用它'),()=>send(ask.value,ask.host),'cb-models-act cb-models-yes',{disabled:busy}),btn(t('取消'),quit,'cb-models-act',{disabled:busy})):
        open?group(
          h('input',{ref:field,type:'text',inputMode:'url',className:'cb-models-input',autoComplete:'off',spellCheck:false,autoCapitalize:'off',autoCorrect:'off',autoFocus:mode==='edit',
            'aria-label':t('网关地址'),placeholder:t('把网关地址粘贴到这里'),disabled:busy,
            onKeyDown:e=>{
              if(e.key!=='Escape'){e.stopPropagation();if(e.key==='Enter')save();return}
              if(mode==='edit'){e.stopPropagation();quit()}
              else if(e.target.value){e.stopPropagation();e.target.value=''}
            }}),
          btn(t(busy?'正在查':'保存'),save,'cb-models-act cb-models-save',{disabled:busy}),
          mode==='edit'&&btn(t('取消'),quit,'cb-models-act',{disabled:busy}),
          next&&!g.from&&span('cb-models-tells',t('存好地址，下一步填密钥，密钥只会发给这个域名。'))):
        mode==='del'?group(span('cb-models-had',t('删掉这个地址？')),span('cb-grow'),
          btn(t(busy?'正在删':'删掉'),()=>send(''),'cb-models-act cb-models-danger',{disabled:busy}),btn(t('不删'),()=>set(''),'cb-models-act',{disabled:busy})):
        group(h('span',{className:'cb-models-had'},h('b',null,g.host)),span('cb-grow'),
          btn(t('换一个'),()=>{fail('');set('edit')},'cb-models-act'),btn(t('删掉'),()=>{fail('');set('del')},'cb-models-act')),
        issue&&h('span',{className:'cb-models-issue',role:'alert'},modelsWord(issue)))
    }
    // What a service is for, in a word or two: enough to tell the rows apart.
    const MODELS_KINDS=[['img.','出图'],['vid.','视频'],['aud.music','配乐'],['aud.sfx','音效'],['aud.tts','配音'],['asr','转文字']]
    const modelsKinds=gives=>MODELS_KINDS.filter(([id])=>gives.some(g=>g.startsWith(id))).map(([,word])=>t(word)).join(' · ')
    // One service: a row (its name, what it is for, its state in a word). Pressed, it opens in place: the key, and what
    // can be done with it. The one he has to act on is open already.
    function ModelsProvider({p,focus,sought,denied}){
      const row=useRef()
      const [testing,run]=useState(null),[issue,fail]=useState('')
      const has=p.keys.some(k=>k.set),mine=p.keys.some(k=>k.set&&k.from==='panel')
      // The main key is accepted by all routes, but may lack model permissions.
      const main=p.keys.find(k=>k.main),rest=main?p.keys.filter(k=>k!==main):[]
      const refused=k=>{
        const prefix=k.var==='MOPASS_IMAGE_AUTH'?'img.':k.var==='MOPASS_VIDEO_AUTH'?'vid.':null
        return !!prefix&&denied.some(r=>r.id.startsWith(prefix))
      }
      const said=issue?{ok:false,say:issue}:p.tested,hard=!!said&&!said.ok&&!MODELS_SOFT.includes(said.say)
      const [open,show]=useState(()=>focus||denied.length>0||hard)
      // The keys for one thing only: the one that answers a refusal and the ones already filled show; the others wait.
      const near=rest.filter(k=>refused(k)||k.set),far=rest.filter(k=>!near.includes(k))
      const [apart,spread]=useState(false)
      useEffect(()=>{if(denied.length||focus||hard)show(true)},[denied.length,focus,hard])
      // 「去填」 brings him to the field itself, whether or not the row was open; so does an address that still wants its key.
      const [aim,take]=useState(null)
      useEffect(()=>{if(sought){show(true);take(sought)}},[sought])
      useEffect(()=>{
        if(!aim)return
        const el=row.current?.querySelector('.cb-models-input')||row.current?.querySelector('button')
        el?.scrollIntoView({block:'center'});el?.focus()
      },[aim])
      useEffect(()=>()=>testing?.abort(),[testing])
      async function test(){
        const stop=new AbortController()
        run(stop);fail('')
        try{
          await modelsTest(p.id,stop.signal)
          if(!stop.signal.aborted)await modelsLoad()
        }catch(e){if(stop.signal.aborted)return;fail(modelsSay(e.code));if(e.code==='no_endpoint')await modelsLoad()}
        run(now=>now===stop?null:now)
      }
      const gateway=p.id==='mopass'
      // A saved key is asked about at once (afterSave). A service with no free question is not: then nothing leaves here.
      const asks=p.checks!==false,tells=!asks?t('保存时只存在这台电脑上，不会发出去。'):
        t(gateway?'保存时会发给 {p} 查一次模型列表，不生成。只填它的密钥。':'保存时会发给 {p} 查一次能不能用，不生成，不花钱。').replace('{p}',gateway&&p.gateway?.host||modelsWord(p.name))
      const keyRow=k=>h(ModelsKey,{key:k.var,k,host:p.gateway?.host,tells,afterSave:test})
      // The address stands: with a key that goes there, ask it at once; without one, the key is what comes next.
      const reach=d=>{
        if(d.providers.find(x=>x.id===p.id)?.keys.some(k=>k.set))test()
        else take({})
      }
      const [tone,word]=p.blocked?['none',t(p.blocked==='no_endpoint'?'还差网关地址':p.blocked==='bad_endpoint'?'网关地址不能用':'还查不了')]:testing?['wait',t('正在测')]:denied.length?['no',t('{a}没开通').replace('{a}',denied.map(r=>modelsWord(r.name)).join(t('、')))]:
        hard?['no',t('没通过')]:said?.ok?['ok',t(gateway?'已连接':'能用')]:has?['',t(mine?'已填':'这台机器上已经有了')]:['none',t('没填')]
      // 测一下 sits on the main key's own row (with 换一把 and 删掉) when that key is there; else under the keys.
      const onRow=!!main&&main.set,why=!!said&&!said.ok&&!denied.length
      const tryIt=!testing&&btn(t('测一下'),test,'cb-models-act cb-models-try',{title:t(gateway?'把密钥发给网关查一次模型列表，不生成':'只问一下密钥能不能用，不生成，不花钱')})
      return h('div',{ref:row,className:'cb-models-firm'+(open?' open':'')},
        btn(group(h('b',null,modelsWord(p.name)),span('cb-models-kinds',modelsKinds(p.gives)),span('cb-grow'),
          h('span',{className:'cb-models-status '+tone,role:'status'},testing&&h('i',{className:'cb-models-spin','aria-hidden':true}),word),icon(open?'down':'next')),
          ()=>show(!open),'cb-models-head',{'aria-expanded':open}),
        open&&p.blocked&&div('cb-models-body',p.gateway?h(ModelsGateway,{g:p.gateway,next:!has,after:reach}):div('cb-models-where',modelsWord(modelsSay(p.blocked))),
          p.keys.filter(k=>k.set&&k.from==='panel').map(k=>h(ModelsKey,{key:k.var,k,removeOnly:true}))),
        open&&!p.blocked&&div('cb-models-body',
          p.gateway&&h(ModelsGateway,{g:p.gateway,after:reach}),
          gateway&&said?.ok&&!testing&&div('cb-models-where',modelsWord(said.say)),
          main?h(ModelsKey,{key:main.var,k:main,host:p.gateway?.host,sole:true,tells,afterSave:test,more:onRow&&tryIt}):p.keys.map(keyRow),
          near.map(keyRow),
          !has&&p.where&&div('cb-models-where',modelsWhere(p.where)),
          h('p',{className:'cb-models-fine'},t(asks?'密钥原样存在这台电脑上，没有加密；存好后不再显示，也不会写进给导演的话。点「测一下」和每次生成时，会发给这家服务商；生成可能产生费用。':'密钥原样存在这台电脑上，没有加密；存好后不再显示，也不会写进给导演的话。每次生成时会发给这家服务商，可能产生费用。')),
          // The other one-use keys: not while one of them is the thing he must fill (it is right above, by name), and
          // never under a name that reads like that one.
          far.length>0&&!denied.length&&btn(group(t('按用途分开填'),icon(apart?'down':'next')),()=>spread(!apart),'cb-models-apart',{'aria-expanded':apart,title:t('拿到的是出图、视频各一把时，在这里分开填')}),
          apart&&!denied.length&&far.map(keyRow),
          // Under the keys only while there is something to say: the wait, or why it did not pass.
          // (A refusal is already said at the top and on this row's state: not a third time here.)
          testing?div('cb-models-test',span('cb-models-wait',t('正在问对方，可能要等半分钟')),span('cb-grow'),btn(t('不等了'),()=>{testing.abort();run(null)},'cb-models-act')):
            (has&&!onRow||why)&&div('cb-models-test',has&&!onRow&&tryIt,why&&h('span',{className:'cb-models-said '+(hard?'no':'soft'),role:'status'},modelsWord(said.say)))))
    }
    // The panel: a screen of its own over the films and the board (the director's column stays). Esc or × closes it.
    // Top to bottom: the answer; the services (the one to act on open, the rest a row each; what he must be told about
    // keys stands in the open one, where a key is filled); and the whole list of abilities and tools for whoever asks.
    function ModelsPanel({close,back}){
      const {data,error,list}=useModels(),root=useRef(),[all,more]=useState(false),[sought,seek]=useState(null)
      useEffect(()=>{modelsLoad();root.current?.focus()},[])
      useEsc(root,close)
      const firm=Object.fromEntries((data?.providers||[]).map(p=>[p.id,modelsWord(p.name)]))
      const abilities=list?[...list.must,...list.more].filter(r=>r.kind==='ability'):[]
      const tools=list?[...list.must,...list.more].filter(r=>r.kind==='tool'):[]
      const focus=modelsFocus(data,list)
      return h('section',{ref:root,className:'cb-first-slab cb-models',tabIndex:-1,role:'dialog','aria-label':t('模型')},
        div('cb-first-head',back&&btn(group(icon('back'),t('返回')),back,'cb-first-back'),h('h2',null,t('模型')),span('cb-grow'),
          btn(icon('close'),close,'cb-tool',{title:t('关闭'),'aria-label':t('关闭')})),
        div('cb-first-body',div('cb-first-col',
          !list&&(error?div('cb-models-none',span('',t('没查到这台电脑的情况。')),btn(t('再查一次'),()=>{modelsPut(undefined);modelsLoad()},'cb-models-act')):
            div('cb-models-none',h('i',{className:'cb-models-spin','aria-hidden':true}),span('',t('正在检查这台电脑')))),
          list&&group(
            h(ModelsVerdict,{list,focus,fill:id=>seek({id})}),
            h('h3',{className:'cb-models-label'},t('模型服务')),
            div('cb-models-group',data.providers.map(p=>h(ModelsProvider,{key:p.id,p,focus:p.id===focus,sought:sought?.id===p.id?sought:null,denied:abilities.filter(r=>r.via===p.id&&r.state==='denied')}))),
            div('cb-models-group'+(all?' open':''),
              btn(group(h('b',null,t('全部能力和工具')),span('cb-grow'),icon(all?'down':'next')),()=>more(!all),'cb-models-head',{'aria-expanded':all}),
              all&&div('cb-models-all',
                h('h4',null,t('导演能做什么')),abilities.map(r=>h(ModelsRow,{key:r.id,row:r,via:r.state!=='missing'&&r.state!=='unknown'&&r.via?firm[r.via]:null})),
                h('h4',null,t('这台电脑上的工具')),tools.map(r=>h(ModelsRow,{key:r.id,row:r}))))))))
    }
    STYLES.push(`
@keyframes cb-models-spin{to{transform:rotate(1turn)}}
@scope (.cb-page) to (.cb-chat > *){
 .cb-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
 /* the answer */
 .cb-models-verdict{display:flex;align-items:flex-start;gap:12px;margin:8px 0 0;padding:16px;border-radius:12px}
 .cb-models-verdict.ok{background:var(--raise)}
 .cb-models-verdict.ask{background:color-mix(in srgb,var(--pink) 16%,var(--raise))}
 .cb-models-verdict .cb-models-mark{flex:none;width:24px;height:24px;margin-top:2px;font-size:14px;font-style:normal;font-weight:700}
 .cb-models-verdict h3{margin:0;font-size:22px;line-height:28px;font-weight:600;letter-spacing:.01em}
 .cb-models-needs{flex:1;min-width:0;display:flex;flex-direction:column;gap:8px}
 .cb-models-needs p{margin:0;color:var(--sub);font-size:14px;line-height:20px;user-select:text}
 .cb-models-need{display:flex;align-items:center;flex-wrap:wrap;gap:4px 16px;min-height:44px}
 .cb-models-need+.cb-models-need{padding-top:8px;box-shadow:0 -1px 0 var(--hair)}
 .cb-models-need p{flex:1 1 240px;padding:4px 0}
 .cb-models-need p b{display:block;color:var(--ink);font-size:16px;line-height:22px;font-weight:600}
 .cb-models-aside{display:block;color:var(--dim);font-size:13px;line-height:20px}
 /* the services, and the full list: rows in one raised block, a hair between */
 .cb-models h3.cb-models-label{margin:28px 2px 8px;font-size:13px;line-height:18px;font-weight:600;letter-spacing:.04em;color:var(--dim)}
 .cb-models-group{border-radius:12px;background:var(--raise);overflow:hidden}
 .cb-models-group+.cb-models-group{margin-top:24px}
 .cb-models-firm+.cb-models-firm{box-shadow:0 -1px 0 var(--hair)}
 .cb-models .cb-models-head{display:flex;align-items:center;gap:10px;width:100%;min-height:52px;padding:4px 12px 4px 16px;border-radius:0;text-align:left;font-size:14px;line-height:20px;font-weight:400}
 .cb-models .cb-models-head:hover{background-color:color-mix(in oklab,var(--raise) 92%,var(--ink))}
 .cb-models-head b{flex:none;font-weight:600}
 .cb-models-head>svg{flex:none;width:16px;height:16px;color:var(--dim)}
 .cb-models-kinds{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dim);font-size:13px}
 .cb-models-status{flex:none;display:flex;align-items:center;gap:6px;color:var(--sub);font-size:14px;white-space:nowrap}
 .cb-models-status.none{color:var(--dim)}
 .cb-models-status.ok{color:#45E08A}
 .cb-models-status.ok::before{content:'';width:8px;height:8px;border-radius:50%;background:currentColor}
 /* several things refused at once: their names take a second line, not the service's own */
 .cb-models-status.no{flex:0 1 auto;min-width:0;color:var(--pink);font-weight:600;white-space:normal;text-align:right}
 .cb-models-body{display:flex;flex-direction:column;gap:4px;padding:0 12px 10px 16px}
 .cb-models-key{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;min-height:44px}
 .cb-models-keyname{flex:1 1 100%;margin-top:6px;color:var(--sub);font-size:13px;line-height:18px;font-weight:600}
 .cb-models .cb-models-apart{align-self:flex-start;min-height:44px;margin-left:-6px;padding:0 6px;gap:2px;color:var(--sub);font-size:13px;font-weight:500}
 .cb-models .cb-models-apart:hover{background-color:transparent;color:var(--ink)}
 .cb-models-apart svg{width:15px;height:15px}
 /* the gateway's address, and the question before it is saved */
 .cb-models-held{flex:1 1 100%;color:var(--sub);font-size:13px;line-height:20px}
 .cb-models-tells{flex:1 1 100%;color:var(--sub);font-size:13px;line-height:20px;overflow-wrap:anywhere;user-select:text}
 /* two fields of one service: the same sentence once, under the first */
 .cb-models-key:has(.cb-models-tells)~.cb-models-key:not(.cb-models-gate) .cb-models-tells{display:none}
 .cb-models-gate .cb-models-had{min-width:0;overflow-wrap:anywhere}
 .cb-models-gate .cb-models-had b{font-weight:600}
 .cb-models-gate small{display:block;color:var(--sub);font-size:13px;line-height:20px}
 .cb-models-sure{flex:1 1 100%;display:flex;align-items:center;flex-wrap:wrap;gap:8px;outline:0}
 .cb-models-sure p{flex:1 1 240px;margin:0;color:var(--sub);font-size:14px;line-height:20px;user-select:text}
 .cb-models-sure p b{display:block;color:var(--ink);font-size:16px;line-height:22px;font-weight:600;overflow-wrap:anywhere}
 /* one set of controls: 44 high as seen, and the buttons round like the page's others */
 .cb-models .cb-models-input{flex:1 1 180px;min-width:0;height:44px;padding:0 12px;border:0;border-radius:12px;background:var(--well);color:var(--ink);font-size:14px;
  box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-models .cb-models-input:focus{box-shadow:inset 0 0 0 1.5px var(--focus)}
 .cb-models .cb-models-input::placeholder{color:var(--dim)}
 .cb-models-had{color:var(--ink);font-size:14px;line-height:20px}
 .cb-models-had.dim{color:var(--dim)}
 .cb-models .cb-models-act{flex:none;height:44px;min-width:0;padding:0 20px;border:0;border-radius:999px;background:var(--raise-2);color:var(--ink);font-size:14px;font-weight:600;white-space:nowrap}
 .cb-models :is(.cb-models-go,.cb-models-save){min-width:90px;justify-content:center}
 .cb-models .cb-models-act:not(:disabled):hover{background:color-mix(in oklab,var(--raise-2) 82%,var(--ink))}
 /* the one main button of the panel: 保存, once there is something to save */
 .cb-models .cb-models-input:not(:placeholder-shown)+.cb-models-save,.cb-models .cb-models-input:not(:placeholder-shown)+.cb-models-save:hover{background:var(--ink);color:var(--stage)}
 .cb-models .cb-models-go,.cb-models .cb-models-go:not(:disabled):hover{background:var(--ink);color:var(--stage)}
 .cb-models:has(.cb-models-input:not(:placeholder-shown)) .cb-models-go,.cb-models:has(.cb-models-input:not(:placeholder-shown)) .cb-models-go:not(:disabled):hover{background:var(--raise-2);color:var(--ink)}
 .cb-models .cb-models-yes,.cb-models .cb-models-yes:not(:disabled):hover{background:var(--ink);color:var(--stage)}
 .cb-models:has(.cb-models-yes) .cb-models-go,.cb-models:has(.cb-models-yes) .cb-models-go:not(:disabled):hover{background:var(--raise-2);color:var(--ink)}
 .cb-models .cb-models-danger{color:var(--pink)}
 .cb-models-issue{flex:1 1 100%;padding-bottom:6px;color:var(--pink);font-size:14px;line-height:20px}
 .cb-models-where{padding:2px 0 6px;color:var(--sub);font-size:13px;line-height:20px;user-select:text}
 .cb-models a.cb-models-link{display:inline;min-width:0;min-height:0;padding:0;border-radius:4px;color:var(--blue);font-weight:500;text-decoration:underline;text-underline-offset:3px;user-select:text}
 .cb-models a.cb-models-link:hover{background-color:transparent;color:var(--ink)}
 .cb-models-test{display:flex;align-items:center;flex-wrap:wrap;gap:0 8px;min-height:44px}
 .cb-models-wait{color:var(--dim);font-size:14px}
 .cb-models-said{flex:1 1 200px;font-size:14px;line-height:20px;color:var(--pink)}
 .cb-models-said.soft{color:var(--sub)}
 .cb-models-spin{flex:none;width:14px;height:14px;border-radius:50%;border:2px solid var(--raise-2);border-top-color:var(--ink);animation:cb-models-spin .8s linear infinite}
 .cb-models-none{display:flex;align-items:center;gap:8px;min-height:56px;color:var(--sub)}
 .cb-models-fine{margin:4px 0;color:var(--sub);font-size:13px;line-height:20px}
 /* the whole list, for whoever asks */
 .cb-models-all{padding:0 0 6px}
 .cb-models h4{margin:10px 16px 2px;font-size:13px;line-height:18px;font-weight:600;letter-spacing:.04em;color:var(--dim)}
 .cb-models-row{display:grid;grid-template-columns:20px minmax(0,auto) auto 1fr;align-items:center;column-gap:10px;min-height:40px;padding:4px 16px;font-size:14px;line-height:20px}
 .cb-models-state{color:var(--sub);font-size:14px}
 .cb-models-row:is(.missing,.denied):not(.spare) .cb-models-state{color:var(--pink);font-weight:600}
 .cb-models-row.spare .cb-models-name{color:var(--sub)}
 .cb-models-say{justify-self:end;text-align:right;color:var(--dim);font-size:13px;line-height:20px;user-select:text}
 @container (width < 560px){.cb-models-say{grid-column:2 / -1;justify-self:start;text-align:left}.cb-models-kinds{display:none}}
 .cb-models-mark{display:grid;place-items:center;width:20px;height:20px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--dim);color:#0B0B0D;font-style:normal}
 .cb-models-mark.ok{background:#45E08A;box-shadow:none}
 .cb-models-mark.partial{background:linear-gradient(90deg,#45E08A 50%,transparent 50%);box-shadow:inset 0 0 0 1.5px #45E08A}
 .cb-models-mark.denied{color:var(--pink);font-weight:700;box-shadow:inset 0 0 0 2px currentColor}
 .cb-models-row:not(.spare) .cb-models-mark.missing{box-shadow:inset 0 0 0 2px var(--pink)}
 @media(prefers-reduced-motion:reduce){.cb-models-spin{animation:none;border-top-color:var(--raise-2);border-right-color:var(--ink)}}
}
`)
    // ------------------------------------------------------------------ 口味: what he wants in every film
    // One markdown file the director reads before starting (host/taste.js): `## ` is a heading, `- ` one thing under it, and
    // what is set in under a thing belongs to it. This page changes one thing at a time and leaves the rest as written.
    const tasteWords={'口味':'Taste','每部片开工前，导演都会先读这些。某部片想不一样，直接跟导演说。':'The director reads this before every film. If one film should differ, just say so there.',
      '写一条以后都要的':'Something you always want','比如：片尾别拖':'For example: keep the ending short','记下':'Add',
      '还没有。写一条，或者跟导演说「以后都这样」。':'Nothing yet. Write one, or tell the director “always do it this way”.','新记下的':'New','{n} 条':'{n}',
      '没读到口味清单。':'Could not read the list.','没存上，你写的还在，再按一次。':'Not saved. Your words are still here; press again.','改这一条':'Edit','删掉了':'Deleted','放回去':'Put it back','存好':'Save'}
    for(const [k,v] of Object.entries(tasteWords)){en[k]??=v;zh[k]??=k}
    // <pure:taste>
    const TASTE_NEW='新记下的'
    function tasteRead(text){
      const top=[],groups=[];let g=null,item=null
      const add=line=>{item=[line];g.items.push(item)}
      for(const line of String(text||'').replace(/\r\n?/g,'\n').split('\n')){
        const head=/^##\s+(.*\S)/.exec(line)
        if(head){g={name:head[1],items:[]};groups.push(g);item=null}
        else if(/^[-*] /.test(line)){if(!g){g={name:'',items:[]};groups.push(g)}add(line)}
        else if(!g)top.push(line)
        else if(!line.trim()||/^\s/.test(line)){if(item)item.push(line)}
        else add(line)
      }
      return {top:top.join('\n').trimEnd(),groups:groups.map(x=>({name:x.name,items:x.items.map(i=>i.join('\n').trimEnd())}))}
    }
    const tasteWrite=doc=>[doc.top,...doc.groups.map(g=>[g.name&&'## '+g.name,g.items.join('\n')].filter(Boolean).join('\n\n'))].filter(Boolean).join('\n\n')+'\n'
    // One thing as he reads and types it, and back.
    const tasteText=raw=>raw.replace(/^[-*] /,'').replace(/\n {2}/g,'\n')
    const tasteRaw=text=>'- '+text.trim().replace(/^[-*] /,'').replace(/\n(?=[^\n])/g,'\n  ')
    // The first sentence is what he wants; the rest is where it came from.
    function tasteLead(raw){
      const s=tasteText(raw).replace(/\*\*|`/g,'').replace(/\n\s*(?:[-*] )?/g,' ').trim(),m=/^.*?(?:[。！？](?![」』”）])|[.!?](?= ))/.exec(s)
      return m&&m[0].length<s.length?[m[0],s.slice(m[0].length).trim()]:[s,'']
    }
    const tasteGroup=(doc,name)=>{
      let g=doc.groups.find(x=>x.name===name)
      if(!g){g={name,items:[]};name===TASTE_NEW?doc.groups.unshift(g):doc.groups.push(g)}
      return g
    }
    const tasteAdd=text=>doc=>{tasteGroup(doc,TASTE_NEW).items.push(tasteRaw(text))}
    // The thing may be gone, or changed by the director, since he opened it: then what he wrote is added, never lost.
    const tasteEdit=(name,raw,text)=>doc=>{const g=tasteGroup(doc,name),i=g.items.indexOf(raw);i<0?g.items.push(tasteRaw(text)):g.items[i]=tasteRaw(text)}
    const tasteDrop=(name,raw)=>doc=>{const g=tasteGroup(doc,name),i=g.items.indexOf(raw);if(i>=0)g.items.splice(i,1)}
    const tasteBack=({name,raw,at})=>doc=>{const g=tasteGroup(doc,name);if(!g.items.includes(raw))g.items.splice(at,0,raw)}
    // </pure:taste>
    // What he is typing here outlives the page, as in the start box.
    const TASTE_KEY='cb-taste-draft'
    const tasteKept=()=>{try{const d=JSON.parse(localStorage.getItem(TASTE_KEY));return {add:String(d?.add||''),edit:d?.edit?.raw?d.edit:null}}catch{return {add:'',edit:null}}}
    function TastePanel({close}){
      const root=useRef(),flight=useRef(false),[data,put]=useState(null),[error,fail]=useState(null),[lost,miss]=useState(false),[busy,work]=useState(false)
      const [draft,type]=useState(tasteKept),[open,show]=useState(()=>draft.edit?{[draft.edit.name]:true}:{}),[gone,drop]=useState(null)
      const load=()=>{fail(null);request('taste').then(put,fail)}
      useEffect(()=>{load();root.current?.focus()},[])
      useEsc(root,close)
      const keep=next=>{
        const d={...draft,...next};type(d)
        try{d.add||d.edit?localStorage.setItem(TASTE_KEY,JSON.stringify(d)):localStorage.removeItem(TASTE_KEY)}catch{}
      }
      async function change(step){
        if(flight.current)return false
        flight.current=true;work(true);miss(false)
        try{
          for(let now=data,i=0;;i++){
            const doc=tasteRead(now.text);step(doc)
            try{put(await post('taste',{text:tasteWrite(doc),rev:now.rev}));return true}
            catch(e){if(e.code!=='stale'||i>2)throw e;now=await request('taste')}
          }
        }catch(e){console.warn('[clapperboard] taste',e);miss(true);return false}
        finally{flight.current=false;work(false)}
      }
      const doc=data&&tasteRead(data.text),groups=doc?doc.groups.filter(g=>g.items.length||gone?.name===g.name):[]
      const few=groups.reduce((n,g)=>n+g.items.length,0)<=12
      const add=async()=>{if(draft.add.trim()&&await change(tasteAdd(draft.add))){keep({add:''});drop(null);show(o=>({...o,[TASTE_NEW]:true}))}}
      const save=async()=>{const {name,raw,text}=draft.edit;if(!text.trim())return;if(text===tasteText(raw)||await change(tasteEdit(name,raw,text)))keep({edit:null})}
      const remove=async()=>{
        const {name,raw}=draft.edit,at=doc.groups.find(g=>g.name===name)?.items.indexOf(raw)??0
        if(await change(tasteDrop(name,raw))){keep({edit:null});drop({name,raw,at:Math.max(0,at)})}
      }
      const undo=async()=>{if(await change(tasteBack(gone)))drop(null)}
      const enter=go=>e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent?.isComposing&&e.keyCode!==229){e.preventDefault();go()}}
      const failed=lost&&h('p',{className:'cb-models-issue',role:'alert'},t('没存上，你写的还在，再按一次。'))
      const back=()=>h('div',{key:'gone',className:'cb-taste-gone',role:'status'},span('',t('删掉了')),btn(t('放回去'),undo,'cb-models-act',{disabled:busy}))
      const one=(g,raw,i)=>{
        if(draft.edit?.raw===raw&&draft.edit.name===g.name)return h('div',{key:raw+i,className:'cb-taste-edit'},
          h('textarea',{value:draft.edit.text,rows:3,maxLength:4000,autoFocus:true,'aria-label':t('改这一条'),onChange:e=>keep({edit:{...draft.edit,text:e.target.value}}),onKeyDown:enter(save)}),
          failed,div('cb-taste-acts',btn(t('删掉'),remove,'cb-models-act cb-models-danger',{disabled:busy}),span('cb-grow'),
            btn(t('取消'),()=>{miss(false);keep({edit:null})},'cb-models-act',{disabled:busy}),btn(t('存好'),save,'cb-models-act cb-taste-main',{disabled:busy||!draft.edit.text.trim()})))
        const [lead,rest]=tasteLead(raw)
        return btn(group(h('b',null,lead),rest&&span('',rest)),()=>{miss(false);drop(null);keep({edit:{name:g.name,raw,text:tasteText(raw)}})},'cb-taste-item',{key:raw+i,title:t('改这一条')})
      }
      return h('section',{ref:root,className:'cb-first-slab cb-models cb-taste',tabIndex:-1,role:'dialog','aria-label':t('口味')},
        div('cb-first-head',h('h2',null,t('口味')),span('cb-grow'),btn(icon('close'),close,'cb-tool',{title:t('关闭'),'aria-label':t('关闭')})),
        div('cb-first-body',div('cb-first-col',
          h('p',{className:'cb-taste-say'},t('每部片开工前，导演都会先读这些。某部片想不一样，直接跟导演说。')),
          !data?(error?div('cb-models-none',span('',t('没读到口味清单。')),btn(t('再试一次'),load,'cb-models-act')):div('cb-models-none',h('i',{className:'cb-models-spin','aria-hidden':true}))):group(
            div('cb-taste-add',h('textarea',{value:draft.add,rows:2,maxLength:4000,'aria-label':t('写一条以后都要的'),placeholder:t('比如：片尾别拖'),onChange:e=>keep({add:e.target.value}),onKeyDown:enter(add)}),
              btn(t('记下'),add,'cb-models-act'+(draft.add.trim()?' cb-taste-main':''),{disabled:busy||!draft.add.trim()})),
            !draft.edit&&failed,
            groups.length?div('cb-models-group cb-taste-list',groups.map(g=>{
              const on=open[g.name]??(few||gone?.name===g.name),rows=g.items.map((raw,i)=>one(g,raw,i))
              if(gone?.name===g.name)rows.splice(gone.at,0,back())
              return div('cb-models-firm',
                btn(group(h('b',null,g.name===TASTE_NEW||!g.name?t(TASTE_NEW):g.name),span('cb-grow'),span('cb-taste-n',t('{n} 条').replace('{n}',g.items.length)),icon(on?'down':'next')),
                  ()=>show(o=>({...o,[g.name]:!on})),'cb-models-head',{'aria-expanded':on}),
                on&&div('cb-taste-items',rows))
            })):h('p',{className:'cb-taste-none'},t('还没有。写一条，或者跟导演说「以后都这样」。'))))))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-taste .cb-taste-say{margin:8px 0 16px;color:var(--sub);font-size:14px;line-height:22px}
 .cb-taste-add{display:flex;align-items:flex-end;gap:8px;padding:8px 8px 8px 16px;border-radius:16px;background:var(--raise);box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-taste-add:focus-within{box-shadow:inset 0 0 0 1.5px var(--focus)}
 .cb-taste textarea{display:block;flex:1;min-width:0;width:100%;min-height:44px;max-height:320px;padding:10px 0;field-sizing:content;overflow:auto;color:var(--ink);font-size:15px;line-height:24px}
 .cb-taste textarea::placeholder{color:var(--dim)}
 .cb-models .cb-taste-main,.cb-models .cb-taste-main:not(:disabled):hover{background:var(--ink);color:var(--stage)}
 .cb-taste-list{margin-top:24px}
 .cb-taste-n{flex:none;color:var(--dim);font-size:13px;font-variant-numeric:tabular-nums}
 .cb-taste-items{padding:0 0 8px}
 .cb-taste .cb-taste-item{display:block;width:100%;min-height:44px;height:auto;padding:10px 16px;border-radius:0;text-align:left;white-space:normal;font-weight:400}
 .cb-taste .cb-taste-item:hover{background-color:color-mix(in oklab,var(--raise) 92%,var(--ink))}
 .cb-taste-item b{display:block;color:var(--ink);font-size:14px;line-height:22px;font-weight:500;overflow-wrap:anywhere}
 .cb-taste-item span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;margin-top:2px;color:var(--dim);font-size:13px;line-height:20px;overflow-wrap:anywhere}
 .cb-taste-edit{margin:4px 8px;padding:4px 8px 8px;border-radius:12px;background:var(--well);box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-taste-edit textarea{padding:8px}
 .cb-taste-acts{display:flex;align-items:center;gap:8px}
 .cb-taste-gone{display:flex;align-items:center;gap:12px;min-height:52px;padding:4px 16px;color:var(--sub);font-size:14px}
 .cb-taste-none{margin:24px 2px;color:var(--sub);font-size:14px;line-height:22px}
}`)
    // ------------------------------------------------------------------ the first screen, 怎么用, and 「第一次出现时说一句」
    // Three people who had never seen the board opened it and did not know it makes films, where a new film starts, what
    // sending does or that the machine had no model keys. So: one screen that says what this is in a sentence, three steps,
    // what is ready on this machine, and one button that starts the first film. It opens by itself the first time on a
    // machine (and on an empty library while something he must have is missing); 怎么用 at the foot of the films opens the
    // same screen any time. It and the 模型 panel (16-models.js) are screens over the films and the board; the director's
    // column stays as it is.
    //
    // 「第一次出现时说一句」 — how to use it (ux-turn: the lamp, 设定, the 还没发 list call this):
    //   const off=firstTime(key,anchor,text,{pri,action})      // anywhere; call off() when the thing goes away for good
    //     key     one name per note, remembered per machine (localStorage cb-first-seen): said once, then never again
    //     anchor  the element it stands beside: an element, a function (root)=>element|null, or a selector inside the page.
    //             The note shows only while the anchor is on screen; when it leaves, the note goes uncounted and waits.
    //     text    one sentence, already through t()
    //     pri     the more important note first (default 0); one note at a time; one being read is never swapped out
    //     action  {label,run}: one more button before 知道了 (pressing it counts as read)
    //     up      stand above the anchor when there is room (what is right under it must stay readable)
    //   The note stands below its anchor (above when there is no room), never over it; 知道了 puts it away for good.
    //   firstTimeAgain() forgets what was read (怎么用 → 把提示再出一遍).
    // One switch for walk-throughs and recordings: localStorage cb-quiet === '1' → the first screen never opens by itself
    // and no note shows (nothing is marked read by it; 怎么用 pressed by hand still opens). It is read each time, no reload.
    const guideWords={'写在中间，按「发给导演」。也可以丢进图片、视频或链接。':'Write it in the middle and press “Send to the director”. Or drop in a picture, clips or a link.',
      '要 AI 导演出画面，还差：':'For the AI director to make pictures, still needed: '}
    Object.assign(en,guideWords)
    Object.assign(zh,Object.fromEntries(Object.keys(guideWords).map(k=>[k,k])))
    // <pure:tips>
    const tipIdle=(seen,quiet)=>({seen:[...(seen||[])],offers:[],here:[],cur:null,quiet:!!quiet})
    // The one showing stays while its thing is on screen; otherwise the most important of those on screen, first offered first.
    function tipPick(s){
      if(s.quiet)return null
      if(s.cur&&s.here.includes(s.cur))return s.cur
      let best=null
      for(const o of s.offers)if(s.here.includes(o.key)&&(!best||o.pri>best.pri))best=o
      return best?best.key:null
    }
    // offer {key,pri} | withdraw {key} | dismiss {key} (read: never again) | present {keys} (whose things are on screen) | reset
    function tipStep(s,a){
      let next
      if(a.type==='offer'){
        const pri=a.pri||0,old=s.offers.find(o=>o.key===a.key)
        if(s.seen.includes(a.key)||old&&old.pri===pri)return s
        next={...s,offers:old?s.offers.map(o=>o===old?{...o,pri}:o):[...s.offers,{key:a.key,pri}]}
      }else if(a.type==='withdraw'){
        if(!s.offers.some(o=>o.key===a.key))return s
        next={...s,offers:s.offers.filter(o=>o.key!==a.key),here:s.here.filter(k=>k!==a.key)}
      }else if(a.type==='dismiss'){
        next={...s,seen:s.seen.includes(a.key)?s.seen:[...s.seen,a.key],offers:s.offers.filter(o=>o.key!==a.key),here:s.here.filter(k=>k!==a.key)}
      }else if(a.type==='present'){
        const here=s.offers.map(o=>o.key).filter(k=>a.keys.includes(k))
        if(here.length===s.here.length&&here.every((k,i)=>k===s.here[i]))return s
        next={...s,here}
      }else if(a.type==='reset')next={...s,seen:[]}
      else if(a.type==='quiet'){
        if(!!a.on===!!s.quiet)return s
        next={...s,quiet:!!a.on}
      }
      else return s
      const cur=tipPick(next)
      return cur===next.cur?next:{...next,cur}
    }
    // </pure:tips>
    // <pure:guide>
    // Does the first screen open by itself? null: not known yet (films or models still loading).
    // Never opened on this machine: yes. Closed once: only on an empty library while something he must have is missing.
    function guideAuto({seen,films,lack,quiet}){
      if(quiet)return false
      if(!films)return null
      if(!seen)return true
      if(films.some(f=>f.state!=='archived'))return false
      if(lack==null)return null
      return lack>0
    }
    // </pure:guide>
    const TIP_KEY='cb-first-seen',GUIDE_KEY='cb-guide-seen',QUIET_KEY='cb-quiet'
    const quietAll=()=>{try{return localStorage.getItem(QUIET_KEY)==='1'}catch{return false}}
    const tipHub={state:tipIdle((()=>{try{const v=JSON.parse(localStorage.getItem(TIP_KEY)||'[]');return Array.isArray(v)?v.filter(x=>typeof x==='string'):[]}catch{return []}})(),quietAll()),
      reg:new Map(),subs:new Set()}
    function tipDo(action){
      // The switch is read on every step, so setting it takes hold at the next thing that happens.
      const was=tipHub.state,next=tipStep(tipStep(was,{type:'quiet',on:quietAll()}),action)
      if(next===was)return
      tipHub.state=next
      if(next.seen!==was.seen)try{localStorage.setItem(TIP_KEY,JSON.stringify(next.seen))}catch{}
      tipHub.subs.forEach(fn=>fn())
    }
    function firstTime(key,anchor,text,opts={}){
      const entry={anchor,text,pri:opts.pri||0,action:opts.action,up:!!opts.up}
      tipHub.reg.set(key,entry)
      tipDo({type:'offer',key,pri:entry.pri})
      return ()=>{if(tipHub.reg.get(key)===entry){tipHub.reg.delete(key);tipDo({type:'withdraw',key})}}
    }
    function firstTimeAgain(){
      tipDo({type:'reset'});onceReset()
      for(const [key,entry] of tipHub.reg)tipDo({type:'offer',key,pri:entry.pri})
    }
    // The notes of one page. `quiet`: a screen is over the page, nothing speaks.
    function TipLayer({quiet:over}){
      const [,paint]=React.useReducer(n=>n+1,0),root=useRef(),note=useRef(),at=useRef('')
      // One thing said at a time (21-say.js): no note over a sentence just said, a thing he opened, or the bubble; and
      // never one that says what the 现在 line already says. It is not counted as read; it waits.
      const who=useAsking(),may=key=>sayNow({told:who.told,panel:sayPanel(who),bubble:who.bubble,tip:key}).tip
      const quiet=over||!may('any')
      useEffect(()=>{tipHub.subs.add(paint);return ()=>{tipHub.subs.delete(paint)}},[])
      const find=key=>{
        const page=root.current?.closest('.cb-page'),a=tipHub.reg.get(key)?.anchor
        if(!page||!a)return null
        let el=null
        try{el=typeof a==='string'?page.querySelector(a):typeof a==='function'?a(page):a}catch{}
        if(!el||!el.isConnected||!page.contains(el))return null
        const r=el.getBoundingClientRect()
        return r.width>0&&r.height>0?el:null
      }
      // Whose things are on screen: asked a few times a second, and only while a note is still waiting to be said.
      const waiting=tipHub.state.offers.length>0
      useEffect(()=>{
        if(!waiting)return
        const look=()=>{if(!document.hidden)tipDo({type:'present',keys:quiet?[]:tipHub.state.offers.map(o=>o.key).filter(k=>may(k)&&find(k))})}
        look()
        const timer=setInterval(look,400)
        return ()=>clearInterval(timer)
      },[waiting,quiet])
      const cur=quiet?null:tipHub.state.cur,entry=cur&&tipHub.reg.get(cur)
      // The note follows its anchor frame by frame while it shows (one rect read; the style is written only when it moves).
      useLayoutEffect(()=>{
        if(!entry)return
        let frame
        const place=()=>{
          frame=requestAnimationFrame(place)
          const el=find(cur),box=note.current,host=root.current
          if(!el||!box||!host)return
          const a=el.getBoundingClientRect(),o=host.getBoundingClientRect(),w=box.offsetWidth,hh=box.offsetHeight
          // It stays inside its anchor's own column (the films, the board), not across the gap between two.
          const c=el.closest('.cb-view,.cb-rail,.cb-chat')?.getBoundingClientRect(),lo=c&&c.width>=w+16?c.left-o.left+8:8,hi=c&&c.width>=w+16?c.right-o.left-w-8:o.width-w-8
          const mid=a.left+a.width/2-o.left,left=Math.round(limit(mid-w/2,lo,Math.max(lo,hi)))
          const under=a.bottom-o.top+10,above=a.top-o.top-10-hh,up=above>=8&&(!!entry.up||under+hh>o.height-8),top=Math.round(up?above:under)
          const sig=left+'/'+top+'/'+up+'/'+Math.round(mid-left)
          if(sig===at.current)return
          at.current=sig
          box.style.translate=left+'px '+top+'px'
          box.style.setProperty('--cb-tip-x',Math.round(limit(mid-left,18,w-18))+'px')
          box.classList.toggle('up',up);box.classList.add('placed')
        }
        at.current='';place()
        return ()=>cancelAnimationFrame(frame)
      },[cur,entry])
      const done=()=>tipDo({type:'dismiss',key:cur})
      return h('div',{ref:root,className:'cb-tip-layer'},entry&&h('div',{ref:note,key:cur,className:'cb-tip',role:'status'},
        span('cb-tip-text',entry.text),
        entry.action&&btn(entry.action.label,()=>{done();entry.action.run()},'cb-tip-act'),
        btn(t('知道了'),done,'cb-tip-ok')))
    }
    // ------------------------------------------------------------------ the three small pictures (our own parts, drawn)
    const guideSvg=(...kids)=>h('svg',{className:'cb-guide-pic',viewBox:'0 0 160 100','aria-hidden':true,fill:'none',strokeLinecap:'round',strokeLinejoin:'round'},...kids)
    const guideSend=(cx,cy)=>group(h('circle',{cx,cy,r:9,style:{fill:'var(--accent)'}}),h('path',{d:`M${cx} ${cy+4}V${cy-4}M${cx-3.5} ${cy-.5}L${cx} ${cy-4}l3.5 3.5`,stroke:'#fff',strokeWidth:1.8}))
    const guideSay=()=>guideSvg(
      h('rect',{x:10,y:24,width:140,height:52,rx:11,style:{fill:'var(--raise-2)'}}),
      h('text',{x:21,y:45,fontSize:9.5,style:{fill:'var(--ink)'}},t('楼下新开的咖啡店，暖一点')),
      h('path',{d:'M139.5 37.5v10',style:{stroke:'var(--focus)'},strokeWidth:1.4}),
      guideSend(134,62))
    const guideMake=()=>guideSvg(
      h('path',{d:'M12 22v-8h8M140 14h8v8M12 54v8h8M140 62h8v-8',style:{stroke:'var(--dim)'},strokeWidth:1.6}),
      h('circle',{cx:57,cy:38,r:3.2,style:{fill:'var(--focus)'}}),h('circle',{className:'cb-guide-ping',cx:57,cy:38,r:3.2,style:{fill:'var(--focus)'}}),
      h('text',{x:66,y:41.5,fontSize:9.5,style:{fill:'var(--ink)'}},t('导演在做')),
      [0,1,2,3].map(i=>h('rect',{key:i,x:12+i*35,y:74,width:31,height:16,rx:3,style:{fill:i<2?'var(--raise-2)':'none',stroke:'var(--raise-2)'},strokeWidth:1.2})))
    const guideMark=()=>guideSvg(
      h('rect',{x:10,y:8,width:140,height:62,rx:6,style:{fill:'var(--raise-2)'}}),
      h('circle',{cx:44,cy:30,r:9,style:{fill:'var(--dim)'},opacity:.55}),h('path',{d:'M10 70V56l30-16 26 12 30-20 54 24v8a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6Z',style:{fill:'var(--dim)'},opacity:.4}),
      h('path',{d:'M88 22c14-7 34-3 36 9s-12 21-27 20-22-10-18-19c2-5 7-9 13-11',stroke:INK,strokeWidth:2.6}),
      h('rect',{x:10,y:78,width:66,height:16,rx:8,style:{fill:'var(--tint)'}}),h('text',{x:18,y:89.3,fontSize:8.5,style:{fill:'var(--blue)'}},t('这里再亮一点')),
      guideSend(140,86))
    // Esc closes a screen from anywhere inside it, and also when nothing has the focus (a button he pressed went away).
    function useEsc(root,close){
      const fn=useRef(close);fn.current=close
      useEffect(()=>{
        const key=e=>{
          if(e.key!=='Escape'||e.defaultPrevented||e.isComposing)return
          const a=document.activeElement
          if(root.current&&(root.current.contains(e.target)||!a||a===document.body)){e.stopPropagation();fn.current()}
        }
        document.addEventListener('keydown',key)
        return ()=>document.removeEventListener('keydown',key)
      },[])
    }
    const guideSeen=()=>{try{return localStorage.getItem(GUIDE_KEY)==='1'}catch{return true}}
    // What is still to be set up, said for what it is needed for: combining takes and a short from one photo work without it,
    // so neither the first screen nor the start box may read as if nothing here works yet.
    function directorLacks(list){
      const names=modelsNames(list)
      return names?t('要 AI 导演出画面，还差：')+names:t('还有东西没配好，导演可能做不出画面。')
    }
    // One sentence, three pictures, whether this machine is ready, one button. Everything else is a press away (模型).
    function Guide({close,auto,has,models,start}){
      const {error,list}=useModels(),root=useRef(),[again,said]=useState(false)
      useEffect(()=>{modelsLoad();root.current?.focus()},[])
      useEsc(root,close)
      const ask=!!list&&!list.ready
      // 把提示再出一遍 only once there is a note he has put away: before that there is nothing to bring back.
      const read=tipHub.state.seen.length>0||again
      const step=(n,pic,title,body)=>h('li',null,pic,div('cb-guide-step',h('b',null,span('cb-guide-n',n),title),h('p',null,body)))
      return h('section',{ref:root,className:'cb-first-slab cb-guide',tabIndex:-1,role:'dialog','aria-label':t('怎么用')},
        div('cb-first-head',h('h2',null,t('怎么用')),span('cb-grow'),btn(icon('close'),close,'cb-tool',{title:t('关闭'),'aria-label':t('关闭')})),
        div('cb-first-body',div('cb-first-col',
          h('h1',null,t('说出你想拍什么，AI 导演替你做成短片。')),
          h('ol',{className:'cb-guide-steps'},
            step(1,guideSay(),t('说一句想拍什么'),t('写在中间，按「发给导演」。也可以丢进图片、视频或链接。')),
            step(2,guideMake(),t('导演做出第一版'),t('要等一阵。做好了，片子出现在中间。')),
            step(3,guideMark(),t('圈、挑、拖，再按发送'),t('这些只是先记下，按了发送导演才收到。'))),
          !list?(error?div('cb-models-none',span('',t('没查到这台电脑的情况。')),btn(t('再查一次'),()=>{modelsPut(undefined);modelsLoad()},'cb-models-act')):
              div('cb-models-none',h('i',{className:'cb-models-spin','aria-hidden':true}),span('',t('正在检查这台电脑')))):
            h('div',{className:'cb-guide-ready'+(list.unsupported?' ask':''),role:'status'},(!ask||list.unsupported)&&modelsMark(ask?'denied':modelsSure(list)),
              list.unsupported?h('b',null,modelsWord(list.unsupported)):span('',ask?directorLacks(list):modelsTitle(list)),
              (ask||list.doubt)&&!list.unsupported&&btn(t('去配置'),models,'cb-first-text cb-guide-setup')))),
        // The way on sits right under what it follows, and stays in sight when the screen is short (the part above scrolls).
        // Starting a film is the one solid button whatever is missing: learning from a clip, combining takes and a short
        // from one photo all work on this machine as it is. Only the director's own pictures need 去配置, so that is plain words.
        div('cb-guide-foot',div('cb-guide-go',btn(t(has?'开一部新片':'开第一部片'),start,'cb-first-main cb-guide-start'),
            auto&&btn(t('稍后再说'),close,'cb-first-text'),span('cb-grow'),
            !auto&&read&&btn(t(again?'好，提示会再出现':'把提示再出一遍'),()=>{firstTimeAgain();said(true)},'cb-first-text',{'aria-disabled':again}))))
    }
    // An empty film's stage says what happens next, all the time: nothing else on the screen did. While the director is at
    // it, the same line says so (the films list row carries the same dot).
    // And while this machine lacks something the director cannot do without, it says that first, with the way to fix it.
    // need: whether what he is about to do needs the director's models at all (34-start.js).
    // put: that his words wait in the director's box has just been said under the start box (34-start.js).
    function VoidSay({film,need=true,put=false}){
      // 「现在轮到谁」（18-turn.js）：发没发出去、导演做到哪了、你有几条还没发，和有片时画面下面那一行是同一句。
      // 都没有时才是这里原来的话（缺什么、接下来会怎样）。
      const list=useModels().list,lack=list?.lack||0,sid=sidOf(film),{pick,say}=useTurn({film,sid})
      const kind=pick?.kind,working=kind==='doing'||kind==='quiet'||kind==='sent'
      const lacks=need&&(lack>0||!!list?.unsupported)&&!working&&(!say||kind==='start'||kind==='unsent'),turn=say&&kind!=='start'&&!(kind==='unsent'&&put)
      const acts={login:()=>account.open?.(),chat:()=>{revealChat(sid);setTimeout(turnChatBottom,120)}}
      const send=()=>turnToComposer(sid,true)
      // 缺东西那一句在他按发送之前一直在（正要发的时候最该看到）；导演已经在做了才让位。
      return div('cb-void-say'+(working?' doing':''),
        turn?group(h('p',{role:'status','data-kind':kind,className:'cb-turn-void'+(say.warn?' warn':'')},say.spin&&h('i',{className:'cb-turn-spin','aria-hidden':true}),say.ok&&icon('check'),say.text,
            kind==='unsent'||kind==='failed'?btn(t('去发送'),send,'cb-void-fix'):null,
            kind==='stopped'?say.acts.filter(a=>acts[a.id]).map(a=>btn(a.label,acts[a.id],'cb-void-fix',{key:a.id})):null),
          say.more&&h('p',{className:'cb-turn-more'},say.more)):null,
        lacks&&h('p',{className:'cb-void-lack',role:'status'},span('',list.unsupported?modelsTitle(list):directorLacks(list)),btn(t(list.unsupported?'看原因':'去配置'),()=>firstRun.open('models'),'cb-void-fix')))
    }
    // What the rail's 模型, 口味 and 怎么用 press, and what 「开第一部片」 asks of the rail (12-rail.js sets newFilm).
    const firstRun={open:()=>{},newFilm:null}
    // Both screens and the notes, mounted once by the shell. E is the shell's layout: with the director's column standing
    // at the right the screens leave it alone.
    function FirstRun({films,film,E,showRail}){
      const {list}=useModels()
      const [guide,setGuide]=useState(null),[models,setModels]=useState(false),[taste,setTaste]=useState(false),decided=useRef(false)
      useEffect(()=>{
        if(decided.current)return
        const auto=guideAuto({seen:guideSeen(),films,lack:list?list.lack:null,quiet:quietAll()})
        if(auto===null)return
        decided.current=true
        if(auto&&!films?.length)setGuide('auto')
      },[films,list])
      useEffect(()=>{
        firstRun.open=which=>{decided.current=true;which==='models'?setModels(true):which==='taste'?setTaste(true):setGuide(g=>g||'asked')}
        return ()=>{firstRun.open=()=>{}}
      },[])
      // The first cut is there: say once what to do with it.
      useEffect(()=>firstTime('first-cut',page=>[...page.querySelectorAll('.cb-view:not(.cb-void) .cb-tools .cb-pen')].find(b=>b.offsetWidth>0)||null,
        t('片子好了。先看一遍；哪里想改，暂停后点「圈一下」。'),{pri:5,up:true}),[])
      function closeGuide(){
        try{localStorage.setItem(GUIDE_KEY,'1')}catch{}
        setGuide(null)
      }
      function start(){closeGuide();setModels(false);showRail();firstRun.newFilm?.()}
      const live=(films||[]).some(f=>f.state!=='archived')
      const right=E.chatOn&&!E.drawer&&!E.narrow?E.chat+(E.lib?0:SPLIT_GAP):0
      const over=models?h(ModelsPanel,{close:()=>setModels(false),back:guide?()=>setModels(false):null}):
        taste?h(TastePanel,{close:()=>setTaste(false)}):
        guide?h(Guide,{close:closeGuide,auto:guide==='auto',has:live,models:()=>setModels(true),start}):null
      return group(h(TipLayer,{quiet:!!over}),over&&h('div',{className:'cb-first',style:{right:right+'px'}},over))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 /* Over every desk on the board (.cb-series is 50): 模型 pressed from inside one must come to the front. */
 .cb-first{position:absolute;inset:0;z-index:60;display:flex;padding:12px;background:var(--paper)}
 .cb-split-narrow .cb-first{padding:0}
 .cb-first-slab{--stage:light-dark(#161618,#0B0B0D);--well:light-dark(#0D0D0F,#050506);--raise:light-dark(#26262B,#212125);
  --raise-2:light-dark(#323238,#2D2D32);--hair:rgba(255,255,255,.09);--ink:#F2F2F0;--sub:#AEAEB4;--dim:#808087;
  --focus:color-mix(in oklab,var(--accent) 55%,var(--white));
  --tint:color-mix(in srgb,var(--accent) 28%,transparent);--blue:color-mix(in oklab,var(--accent) 38%,var(--white));
  flex:1;min-width:0;display:flex;flex-direction:column;border-radius:16px;background:var(--stage);color:var(--ink);overflow:hidden;outline:none;
  container-type:inline-size;animation:cb-arrive 240ms var(--curve)}
 .cb-split-narrow .cb-first-slab{border-radius:0}
 .cb-first-head{flex:none;display:flex;align-items:center;gap:8px;height:60px;padding:0 8px 0 24px}
 .cb-first-head h2{font-size:16px;line-height:24px;font-weight:600;letter-spacing:.02em;color:var(--sub)}
 .cb-first-head .cb-tool{border-radius:50%;color:var(--sub)}
 .cb-first-head .cb-tool:hover{background-color:var(--raise);color:var(--ink)}
 .cb-first .cb-first-back{margin-left:-14px;padding:0 12px 0 6px;border-radius:999px;color:var(--sub);font-size:14px}
 .cb-first .cb-first-back:hover{background-color:var(--raise);color:var(--ink)}
 .cb-first-body{flex:1;min-height:0;overflow-y:auto;padding:4px 24px 32px;scrollbar-color:var(--raise-2) transparent}
 .cb-first-col{margin:0 auto;max-width:640px}
 .cb-first h1{margin:8px 0 10px;font-size:22px;line-height:32px;font-weight:700;letter-spacing:.01em;text-wrap:balance}
 .cb-first .cb-first-main{flex:none;height:48px;padding:0 24px;border-radius:999px;font-size:14px;font-weight:600;white-space:nowrap}
 .cb-first .cb-first-main,.cb-first .cb-first-main:hover{background:var(--ink);color:var(--stage)}
 .cb-first .cb-first-main:hover{transform:scale(1.03)}
 .cb-first .cb-first-text{flex:none;padding:0 12px;border-radius:999px;color:var(--sub);font-size:14px;font-weight:500;white-space:nowrap}
 .cb-first .cb-first-text:not(:disabled):hover{background-color:var(--raise);color:var(--ink)}
 .cb-guide-steps{list-style:none;margin:28px 0 0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
 .cb-guide-steps li{display:flex;flex-direction:column;gap:10px;min-width:0}
 .cb-guide-pic{display:block;width:100%;height:auto;aspect-ratio:16/10;border-radius:12px;background:var(--well);box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-guide-pic text{font-family:inherit;font-weight:500}
 .cb-guide-ping{transform-box:fill-box;transform-origin:center;animation:cb-ping 2s var(--curve) infinite}
 .cb-guide-step b{display:flex;align-items:center;gap:8px;font-size:14px;line-height:22px;font-weight:600}
 .cb-guide-n{flex:none;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--raise-2);font-size:13px;font-variant-numeric:tabular-nums}
 .cb-guide-step p{margin:4px 0 0;color:var(--sub);font-size:14px;line-height:21px}
 /* the sentence, the three steps, what is ready and the way on are one block in the middle of the screen: the way on is
    not a bar at the far bottom. On a short screen the part above the buttons scrolls and the buttons stay. */
 .cb-guide .cb-first-body{flex:0 1 auto;margin-top:auto;padding-bottom:20px}
 .cb-guide .cb-first-col{width:100%}
 .cb-guide-ready{display:flex;align-items:center;flex-wrap:wrap;gap:8px 10px;min-height:44px;margin-top:32px;padding:0 2px;color:var(--sub);font-size:14px;line-height:22px}
 .cb-guide-ready b{flex:1 1 200px;color:var(--ink);font-size:16px;line-height:24px;font-weight:600}
 .cb-guide-ready.ask{min-height:64px;padding:8px 8px 8px 16px;border-radius:12px;background:color-mix(in srgb,var(--pink) 16%,var(--raise))}
 .cb-guide .cb-models-none{margin-top:32px}
 .cb-guide-foot{flex:none;margin-bottom:auto;padding:4px 24px 60px}
 .cb-guide-go .cb-first-text{height:44px}
 .cb-guide-ready .cb-guide-setup{height:44px;color:var(--ink)}
 @media (max-height:640px){.cb-guide-foot{padding:10px 24px 12px;box-shadow:0 -1px 0 var(--hair)}}
 .cb-guide-go{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0 auto;max-width:640px}
 @container (width < 560px){
  .cb-first-body{padding:0 16px 24px}
  .cb-guide-foot{padding:10px 16px 12px}
  .cb-first-head{padding-left:16px}
  .cb-guide-steps{grid-template-columns:minmax(0,1fr);gap:14px}
  .cb-guide-steps li{flex-direction:row;align-items:center;gap:12px}
  .cb-guide-pic{flex:none;width:128px}
 }
 /* the empty film's one line, under its button */
 .cb-void .cb-void-say{position:absolute;left:50%;top:calc(50% + 38px);translate:-50% 0;width:min(88%,440px);display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none}
 .cb-void-say p{margin:0;padding:3px 10px;border-radius:8px;background:var(--stage);display:flex;align-items:center;justify-content:center;gap:8px;
  color:var(--sub);font-size:14px;line-height:21px;text-align:center;text-wrap:balance}
 .cb-void-say.doing p{color:var(--ink);font-weight:500}
 .cb-void-say p.cb-void-lack{padding:0 0 0 12px;border-radius:12px;background:var(--stage);color:var(--sub)}
 .cb-void .cb-void-fix{flex:none;min-height:44px;margin:-4px 0;padding:0 12px 0 8px;border-radius:999px;color:var(--ink);font-size:14px;font-weight:600;white-space:nowrap;pointer-events:auto}
 .cb-void .cb-void-fix:hover{background-color:transparent;color:var(--ink)}
 @container (height < 240px){.cb-void .cb-void-say p:not(.cb-void-lack){display:none}}
 @container (height < 150px){.cb-void .cb-void-say{display:none}}
 /* 「第一次出现时说一句」 */
 .cb-tip-layer{position:absolute;inset:0;z-index:44;pointer-events:none;overflow:hidden}
 .cb-tip{position:absolute;left:0;top:0;max-width:min(320px,calc(100% - 16px));display:flex;align-items:center;gap:4px;padding:4px 4px 4px 12px;border-radius:12px;
  background:#F2F2F0;color:#161618;font-size:14px;line-height:20px;box-shadow:0 8px 24px rgba(0,0,0,.35);pointer-events:auto;visibility:hidden}
 .cb-tip.placed{visibility:visible;animation:cb-pop 240ms cubic-bezier(.34,1.56,.64,1);transform-origin:var(--cb-tip-x,50%) 0}
 .cb-tip::before{content:'';position:absolute;left:var(--cb-tip-x,50%);top:-5px;width:12px;height:12px;margin-left:-6px;border-radius:2px;background:inherit;rotate:45deg}
 .cb-tip.up::before{top:auto;bottom:-5px}
 .cb-tip-text{flex:1;min-width:0;padding:4px 0}
 .cb-tip button{flex:none;min-height:44px;min-width:0;padding:0 12px;border-radius:8px;font-size:14px;font-weight:600;white-space:nowrap;color:#161618}
 .cb-tip button:hover{background-color:rgba(0,0,0,.08)}
 .cb-tip .cb-tip-ok{background:rgba(0,0,0,.08)}
 .cb-tip .cb-tip-ok:hover{background:rgba(0,0,0,.14)}
 @media(prefers-reduced-motion:reduce){.cb-first-slab,.cb-tip.placed{animation:none}.cb-guide-ping{display:none}}
}
`)
    // ------------------------------------------------------------------ 「现在轮到谁」：板子上常驻的一条
    // 三位第一次用的人都不知道发没发、发了之后会怎样、要等多久；真做一部片时板子空了 33 分钟。所以板子上任何时候有一行
    // 答得出「现在轮到谁」，同一时间只说最要紧的一种（turnPick 一处定先后）：
    //   没发出去 › 已发给导演（一闪）› 导演在做（已经几分钟、刚才在做什么；太久没动静就照实说）› 上一轮没做完（没登录就说
    //   没登录，别的只说没做完）› 你有几条还没发给导演
    //   › 新的一版好了 / 导演回话了：没改成 › 导演有几件事等你回 › （空片）说一句想拍什么，按发送
    // 有片、又什么都不用说时这一行是空的（位置留着：它出来、走掉，画面都不动）。
    // 它在两处出现，说的是同一句：有片时在画面下面、工具行底下（TurnLine，70-viewer.js 挂）；空片时在取景框里（VoidSay，
    // 17-guide.js）。片栏那一行的小动点（12-rail.js）问的是同一个 turnDoing。
    // 数据都是现成的：film.work（后台 host/work.js：这一轮何时开始、最后一次有动静、最近一句白话）；输入口里没发的东西
    // （30-chat.js 的 pending / pendingWords / onPending / removeThing）；后台回执（note.answer.verdict）；灯上的数
    // （19-said.js 的 cbWaiting(film).n，灯和片栏用的同一个）。
    // <pure:turn>
    const TURN_SAY_GONE=5*60000,TURN_QUIET=10*60000,TURN_FLASH=2500,TURN_HOLD=15000
    // 等了多久的写法：{k:'lt1'} 不到 1 分钟 | {k:'min',m} | {k:'hr',h,m}。只往下取整，不说「约」。
    function turnAgo(ms){
      const m=Math.floor(Math.max(0,Number(ms)||0)/60000)
      return m<1?{k:'lt1'}:m<60?{k:'min',m}:{k:'hr',h:Math.floor(m/60),m:m%60}
    }
    // 这一轮是不是太久没有新动静了（后台给的 work.at：会话走了一步、调了工具、报了一句、脚本还在它说的等候时间里）。
    function turnStale(work,now){
      const at=Date.parse(work&&work.at)
      return Number.isFinite(at)&&now-at>=TURN_QUIET
    }
    // 片栏的动点、取景框、这一行，问的都是这一个：导演现在在不在做这部片。
    function turnDoing(film){return !!(film&&film.work)}
    // 上一轮没做完（后台 director.stopped：{at, why}，why 只有 'login' 和空两种）→ 现在该怎么说：
    //   'login'  还没登录  | 'again'  那一轮之后他登录了，叫他再发一次  | ''  没做完，原因不猜  | null  没有这回事
    // login {on, at}：DSH 说他现在登没登录（不说就是 undefined）、什么时候登录的。登录着还失败，就不是登录的事。
    function stoppedWhy(stopped,login){
      if(!stopped)return null
      if(stopped.why!=='login')return ''
      if(!login?.on)return 'login'
      return login.at>Date.parse(stopped.at)?'again':''
    }
    // 导演答复「没改」的意见（后台回执 verdict==='not_fixed'，不看它说了什么话），新答复在前。答复之后他又追评了（回到
    // draft）的不算：那一轮已经是他的了。seenAt 之后答复的才算「还没看过」。
    function turnRefused(notes,seenAt){
      const since=Date.parse(typeof seenAt==='string'?seenAt:seenAt?.since)
      return (notes||[]).filter(n=>n&&n.state!=='draft'&&n.state!=='passed'&&n.answer&&n.answer.verdict==='not_fixed'&&
        !(n.answer.at&&seenAt?.seen?.[n.id]===n.answer.at)&&
        !(Number.isFinite(since)&&Date.parse(n.answer.at)<=since)).sort((a,b)=>String(b.answer.at).localeCompare(String(a.answer.at)))
    }
    // 导演的一句回话，摆在「导演没改成 / 导演改好了」的色签旁边时：开头那两个字色签已经说了，不再读第二遍。数据不动，只管显示。
    function saidBody(text){return String(text||'').replace(/^\s*(没改成|没改|改好了|改了)\s*[：:，,。.]\s*/,'').trim()||String(text||'').trim()}
    // 「意见」里一行、画面上一个记号的状态字：导演没改成（带它给的一句原因）。别的状态这里不说。
    function turnNoteNo(n){
      return n&&n.state!=='draft'&&n.answer&&n.answer.verdict==='not_fixed'?{why:String(n.answer.text||'').trim()}:null
    }
    // 输入口的一次变化 → 发送这件事走到哪了。宿主的规矩：按了发送进 sending（输入口锁住）；后台收下，输入口清空回 plain；
    // 没收下（报错、被拒），原样回 plain。所以 sending → plain 时东西还在 = 没发出去，不在了 = 已发。
    // snap {phase,draft,att}；返回 {cur（下次传回来）, event: 'sending' | 'sent' | 'failed' | 'edit' | null}
    // 宿主收下 ≠ 导演收到：导演正在做的时候，宿主把这条排进「下一轮」队列（snap.queue 是队列里现在有几条）。收下的那一刻
    // 队列变长了（或收下后 3 秒内变长——队列的消息可能晚一拍），这次发送是「排着」，不是「已发」；队列变短 = 'dequeued'
    // （投递了，或他在宿主的队列里撤下了：这里分不出，只是不再说「排着」）。带着条的发送以 30-chat.js 的 sendFate 为准（turnPick 的 open / queued）。
    function sendStep(prev,snap){
      const cur={phase:snap.phase,draft:String(snap.draft||''),att:snap.att||0,queue:snap.queue||0,at:snap.at||0}
      if(cur.phase==='sending'){
        if(prev&&prev.phase==='sending')return {cur:{...cur,held:prev.held},event:null}
        return {cur:{...cur,held:{draft:cur.draft,att:cur.att,queue:prev?prev.queue||0:cur.queue}},event:'sending'}
      }
      if(prev&&prev.phase==='sending'&&cur.phase==='plain'){
        const kept=cur.draft===prev.held.draft&&cur.att===prev.held.att&&(cur.draft.trim()!==''||cur.att>0)
        if(kept)return {cur,event:'failed'}
        return cur.queue>prev.held.queue?{cur,event:'queued'}:{cur:{...cur,sentAt:cur.at},event:'sent'}
      }
      if(prev&&prev.phase==='plain'&&cur.phase==='plain'){
        if(cur.queue>(prev.queue||0)&&prev.sentAt&&cur.at-prev.sentAt<3000)return {cur,event:'queued'}
        if(cur.queue<(prev.queue||0))return {cur,event:'dequeued'}
        const keep=prev.sentAt&&cur.at-prev.sentAt<3000?{...cur,sentAt:prev.sentAt}:cur
        return {cur:keep,event:prev.draft!==cur.draft||prev.att!==cur.att?'edit':null}
      }
      return {cur,event:null}
    }
    // 现在说哪一种。s：
    //   now      现在（ms）
    //   flash    {type:'sent'|'failed',at} 刚按过发送的结果，没有是 null
    //   open / queued  带着条发出去、后台还没记账的有几条 / 其中照「排着」说的有几条（30-chat.js sendsOpen）
    //   work     film.work，导演不在做是 null
    //   things   没发的一共几条（30-chat.js pendingCount：条、他自己打的字、没放回输入口的）
    //   fresh    没看过的新版是第几版（他眼前不是它），没有是 0
    //   refused  没看过的「没改成」[{why}]（turnRefused 的结果长度和第一条的原因）
    //   waiting  导演等他回的件数（灯上的数）
    //   cuts     这部片有几版；bound 有没有导演
    //   old      他眼前是旧的第几版（不是最新那一版），不是就 0
    //   cast     导演出了样子等他挑的设定有几项（25-cards.js）
    //   checking 他眼前这一版是导演先交上来、检查还没做完的（后台 versions[].checking）
    // 返回 null（不说）或 {kind,…}
    function turnPick(s){
      const now=s.now,flash=s.flash,age=flash?now-flash.at:0
      const unsent=s.things||0
      // 导演在做 / 刚发出 / 排着的时候又有东西没发：这一句照说，行尾带一个「还有 N 条没发」的入口（left）。
      // 他眼前是旧版：不管这一行在说什么，行尾都带「看新版」（板头不再另放一个）；没别的可说时就说他在看哪一版。
      const left={...(unsent>0?{left:unsent}:{}),...(s.old>0?{old:s.old}:{})},old=s.old>0?{old:s.old}:{}
      if(flash&&flash.type==='failed')return {kind:'failed'}
      // 宿主收下了、排在导演手头这件事后面：一直说到它离开队列，不说「已发给导演」。
      // 带着条的那次发送（s.open：30-chat.js sendsOpen，宿主收下了、后台还没记账的条数）跟着条的判定走：有一条照「排着」
      // 说（s.queued），这一行也说排着；后台记了账（flash 是 30-chat.js 的 'sent' 事件给的）才说「已发给导演」——
      // 这一行自己看见的「队列没变长」不作数。只有字、没有条的那次发送没有账可对，照旧按宿主收下算。
      if(s.queued>0||flash&&flash.type==='queued')return {kind:'queued',...left}
      const told=flash&&flash.type==='sent'&&(flash.proven||!s.open)
      if(told&&age<TURN_FLASH)return {kind:'sent',...left}
      if(s.work){
        const since=Date.parse(s.work.since),at=Date.parse(s.work.at)
        if(turnStale(s.work,now))return {kind:'quiet',ago:turnAgo(now-at),...left}
        // 导演那一句是什么时候说的（work.sayAt）：过了 1 分钟写「N 分钟前」，过了 5 分钟就不再挂着（那已经不是「刚才」）。
        const said=Date.parse(s.work.sayAt),age=Number.isFinite(said)?now-said:0
        return {kind:'doing',ago:Number.isFinite(since)?turnAgo(now-since):null,say:age>=TURN_SAY_GONE?'':s.work.say||'',
          ...(age>=60000&&age<TURN_SAY_GONE?{sayAgo:Math.floor(age/60000)}:{}),first:!s.cuts,...left}
      }
      // 上一轮没做完：一直说到导演又开工、或有一轮做完。刚又发了一次的，不拿上一次的失败说这一次。
      if(s.stopped&&!(told&&age<TURN_HOLD&&!(Date.parse(s.stopped.at)>flash.at)))
        return {kind:'stopped',why:s.stopped.why||'',...left,...(s.fresh>0?{old:s.fresh}:{})}
      // 发出去了，后台还没来得及说导演开工：先接着说「已发给导演」，别闪回「等你回」再跳成「导演在做」。
      // 这中间他又记下了新的：直接说「你有 N 条还没发」，别让「已发给导演」盖住它。
      if(told&&age<TURN_HOLD&&!unsent)return {kind:'sent',...old}
      if(unsent>0)return {kind:'unsent',n:unsent,...old}
      if(s.fresh>0)return {kind:'newcut',n:s.fresh}
      if(s.refused&&s.refused.n>0)return {kind:'refused',n:s.refused.n,why:s.refused.why||'',...old}
      if(s.old>0)return {kind:'older',n:s.old}
      if(s.cast>0)return {kind:'cast',n:s.cast}
      if(s.waiting>0)return {kind:'waiting',n:s.waiting}
      if(s.checking)return {kind:'checking'}
      if(!s.cuts)return s.bound?{kind:'start'}:null
      return null
    }
    // 一种 → 界面上的字和钮。t 是翻译函数（测试里传原样返回的）。
    // 返回 {text, short（放不下 text 时说的那句，也要是整句）, more（第二句，只在取景框里有地方时说）, acts:[{id,label}], spin, go（整行点下去做什么）}
    function turnWords(p,t){
      if(!p)return null
      const put=(s,o)=>t(s).replace(/\{(\w+)\}/g,(_,k)=>o[k])
      const ago=a=>!a?'':a.k==='lt1'?t('刚开始'):a.k==='min'?put('已经 {n} 分钟',{n:a.m}):put('已经 {h} 小时 {n} 分钟',{h:a.h,n:a.m})
      const newer=p.old?[{id:'newcut',label:t('看新版')}]:[]
      const more=[...(p.left?[{id:'list',label:put('还有 {n} 条没发',{n:p.left})}]:[]),...newer]
      if(p.kind==='failed')return {text:t('没发出去 · 你写的都还在'),acts:[{id:'send',label:t('去发送')}],warn:true}
      if(p.kind==='queued')return {text:t('排在导演手头这件事后面'),acts:more,go:'chat',tip:t('去对话里看导演在做什么')}
      if(p.kind==='sent')return {text:t('已发给导演'),acts:more.length?more:newer,ok:true}
      if(p.kind==='doing'){
        const wait=p.first?t('第一版可能要等半小时左右'):''
        return {text:[t('导演在做'),ago(p.ago),p.say?put(p.sayAgo?'{n} 分钟前：{say}':'刚才：{say}',{say:p.say,n:p.sayAgo}):wait].filter(Boolean).join(' · '),
          more:p.say&&wait?wait:'',acts:more,spin:true,go:'chat',tip:t('去对话里看导演在做什么')}
      }
      if(p.kind==='quiet')return {text:put('导演 {n} 分钟没动静',{n:p.ago.k==='hr'?p.ago.h*60+p.ago.m:p.ago.m}),
        acts:more,go:'chat',tip:t('去对话里看导演在做什么')}
      if(p.kind==='stopped'){   // short: said instead where the line has no room for the long one
        if(p.why==='login')return {text:t('导演没接上，因为 DSH 还没登录模型'),short:t('还没登录模型'),more:t(p.door?'你的话还在右边，登录后再发':'你的话还在右边。到 DSH「设置」的「模型」里填好密钥，再发一次'),
          acts:[...(p.door?[{id:'login',label:t('去登录'),main:true}]:[]),...more],warn:true}
        if(p.why==='again')return {text:t('登录好了，到右边把那句话再发一次'),short:t('登录好了，再发一次'),acts:[{id:'chat',label:t('看看'),main:true},...more],ok:true}
        return {text:t('导演这一轮没做完，原因在右边'),short:t('这一轮没做完'),more:t('你的话没丢，也在右边'),acts:[{id:'chat',label:t('看看')},...more],warn:true}
      }
      if(p.kind==='unsent')return {text:put('你有 {n} 条还没发给导演',{n:p.n}),short:put('{n} 条没发',{n:p.n}),acts:[{id:'list',label:t('看看')},{id:'send',label:t('去发送'),main:true},...newer]}
      if(p.kind==='newcut')return {text:put('新的一版好了 · 第 {n} 版',{n:p.n}),acts:[{id:'newcut',label:t('看新版'),main:true}]}
      if(p.kind==='refused')return {text:p.n>1?put('导演回话了：有 {n} 条没改成',{n:p.n}):t('导演回话了：没改成'),more:p.n>1?'':saidBody(p.why),acts:[{id:'refused',label:t('看看'),main:true},...newer]}
      if(p.kind==='checking')return {text:t('导演还在检查这一版'),acts:[]}
      if(p.kind==='older')return {text:put('你在看第 {n} 版',{n:p.n}),acts:[{id:'newcut',label:t('看新版'),main:true}]}
      if(p.kind==='cast')return {text:put('导演出了样子给你挑 · {n} 项',{n:p.n}),acts:[{id:'cast',label:t('看看'),main:true}]}
      if(p.kind==='waiting')return {text:put('导演有 {n} 件事等你回',{n:p.n}),acts:[{id:'lamp',label:t('看看')}]}
      if(p.kind==='start')return {text:t('说一句想拍什么，按发送'),acts:[]}
      return null
    }
    // </pure:turn>
    // 旧数据只存一条「读到哪一刻」；以后按意见记他看到的那一次答复。
    const TURN_READ='cb-turn-read'
    function turnRead(id){try{return JSON.parse(localStorage.getItem(TURN_READ)||'{}')[id]||''}catch{return ''}}
    function turnMarkRead(id,n){
      try{
        const all=JSON.parse(localStorage.getItem(TURN_READ)||'{}')
        const prev=all[id],at=n.answer?.at
        if(!at||String(prev?.seen?.[n.id]||'')>=at)return
        all[id]={since:typeof prev==='string'?prev:prev?.since,seen:{...prev?.seen,[n.id]:at}}
        localStorage.setItem(TURN_READ,JSON.stringify(all))
      }catch{}   // not stored: the line says it once more next time
    }
    // 他看过的最新一版（按片记在这台机器上）。后台的 film.seen 要等那一版的事都过完才记，在那之前他明明看过新版，回头看
    // 旧版时不该再说「新的一版好了」。
    const TURN_CUT='cb-turn-cut'
    function turnCutSeen(id){try{return JSON.parse(localStorage.getItem(TURN_CUT)||'{}')[id]||''}catch{return ''}}
    function turnMarkCut(id,label){
      try{
        const all=JSON.parse(localStorage.getItem(TURN_CUT)||'{}')
        if(!label||all[id]===label)return
        all[id]=label;localStorage.setItem(TURN_CUT,JSON.stringify(all))
      }catch{}   // same
    }
    // DSH 自己的登录：打开登录框（accountSignIn，DSH 留给别的插件用的入口）和他登没登录（accountUi）。两样都跟着 DSH 的
    // 账号功能来去，没有就是没有：那时只写到哪里去登录，不去点 DSH 自己的界面。
    const account={open:null,on:undefined,at:0},accountWatch=new Set()
    function accountDoor(ctx){
      const tell=()=>accountWatch.forEach(f=>f())
      ctx.inject(['accountSignIn'],scope=>{scope.effect(()=>{
        account.open=()=>scope.accountSignIn.open();tell()
        return ()=>{account.open=null;tell()}
      },'clapperboard: sign in')})
      ctx.inject(['accountUi'],scope=>{scope.effect(()=>{
        const read=()=>{
          const view=scope.accountUi.getSnapshot()?.view,on=view?view.status==='credential-stored':undefined
          if(on===account.on)return
          if(on&&account.on===false)account.at=Date.now()
          account.on=on;tell()
        }
        const off=scope.on('account-ui/change',read)
        read()
        return ()=>{off?.();account.on=undefined;tell()}
      },'clapperboard: signed in')})
    }
    // 发送那一刻：订这部片导演的输入口。冷换绑时输入口后到，跟着 chipAwake / retainInfo 重订（同 useChipRev）。
    function useSendWatch(sid,onSent){
      const [flash,setFlash]=useState(null),cb=useRef(onSent)
      cb.current=onSent
      useEffect(()=>{
        setFlash(null)
        if(!sid)return
        let input=null,stop=null,prev=null
        const read=()=>{
          let s
          try{s=input.state.getSnapshot()}catch{return}
          const r=sendStep(prev,{phase:s.phase,draft:s.draft,att:(s.attachmentIds||[]).length,queue:(s.queue||[]).length,at:Date.now()})
          prev=r.cur
          if(r.event==='sent'){setFlash({type:'sent',at:Date.now()});cb.current?.()}
          else if(r.event==='queued'){setFlash({type:'queued',at:Date.now()});cb.current?.()}
          // 离开队列了：不再说「排着」，问后台它到哪了（导演开工了行上自己会说；被撤下的回到「还没发」）。
          else if(r.event==='dequeued'){setFlash(f=>f&&f.type==='queued'&&!(s.queue||[]).length?null:f);cb.current?.()}
          else if(r.event==='failed')setFlash({type:'failed',at:Date.now()})
          else if(r.event==='sending'||r.event==='edit')setFlash(f=>f&&f.type==='failed'?null:f)
        }
        function attach(){
          const next=chipInputOf(sid)
          if(next===input)return
          stop?.();stop=null;input=next;prev=null
          if(input){stop=input.state.subscribe(read);read()}
        }
        chipAwake.add(attach);attach()
        const untie=composerWatch(sid,attach)
        return ()=>{chipAwake.delete(attach);untie?.();stop?.()}
      },[sid])
      // 后台记了账（30-chat.js settleSends 的 'sent'）：这才是「已发给导演」；条的去向变了（排着 / 撤下了）跟着重画。
      const [,tick]=React.useReducer(n=>n+1,0)
      useThings(e=>{
        if(e.sid!==sid)return
        if(e.type==='sent')setFlash({type:'sent',at:Date.now(),proven:true})
        else if(e.type==='queued'||e.type==='unsent')tick()
      })
      // 「已发给导演」到点自己让位：到点重画一次。
      useEffect(()=>{
        if(flash?.type!=='sent')return
        const a=setTimeout(tick,TURN_FLASH+30),b=setTimeout(()=>setFlash(f=>f===flash?null:f),TURN_HOLD+30)
        return ()=>{clearTimeout(a);clearTimeout(b)}
      },[flash])
      return flash
    }
    // 这部片现在该说哪一句。film 是片栏那一行或 GET film 的 film（都带 work、counts、seen）；data 是 GET film 的整包
    //（空片没有）；viewing 是他眼前那一版的名字。
    function useTurn({film,data,sid,viewing,refresh,hush}){
      const id=film.id
      useCastDue()
      // 发出去之后那几次补问跟着这部片走：换了片（或这一行卸了）就取消，不拿上一部片的 refresh 去问。
      const later=useRef([])
      useEffect(()=>()=>{later.current.forEach(clearTimeout);later.current=[]},[id])
      const flash=useSendWatch(sid,()=>{
        // 发出去了：马上、隔一下各问一次后台（导演开工要一两秒才看得出来），不等 10 秒那一轮。
        for(const ms of [600,2500,6000,11000])later.current.push(setTimeout(()=>{try{refresh?.()}catch{};refreshList()},ms))   // the ten-second round asks again
      })
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>onPending(bump),[])
      useEffect(()=>{accountWatch.add(bump);return ()=>{accountWatch.delete(bump)}},[])
      // 等你回的件数：和灯、片栏封面角标同一个数（19-said.js cbWaiting），它变了跟着重画。
      useWaiting()
      // 导演开工 / 停下的那一刻：片栏那一行跟着问一次，不等它自己那一轮（两处说的要是同一件事）。
      const doing=!!film.work,was=useRef(doing)
      useEffect(()=>{if(was.current!==doing){was.current=doing;refreshList()}},[doing])
      // 「已经 6 分钟」自己走：导演在做的时候每 15 秒重画一次。
      useEffect(()=>{
        if(!film.work)return
        const timer=setInterval(bump,15000)
        return ()=>clearInterval(timer)
      },[!!film.work])
      const versions=data?.versions||[],latest=versions.at(-1)
      const no=turnRefused(data?.notes,turnRead(id))
      useEffect(()=>{if(latest&&viewing===latest.label)turnMarkCut(id,latest.label)},[id,viewing,latest?.label])
      const sends=sendsOpen(sid)
      // 直接发出（没排队）到后台记账之间那一小会儿（通常不到一秒，最多 1.5 秒）：这一行先不换话——不抢着说「已发给导演」，
      // 也不闪一下别的再跳回来。记了账就说已发；1.5 秒还没记上就照「排着」说。
      const lastPick=useRef(null)
      const unsure=!!flash&&flash.type==='sent'&&!flash.proven&&sends.open>0&&!sends.queued&&Date.now()-flash.at<1500
      const why=stoppedWhy(film.director?.stopped,account),pick=unsure&&lastPick.current?lastPick.current:turnPick({now:Date.now(),stopped:why===null?null:{at:film.director.stopped.at,why},flash,open:sends.open,queued:sends.queued,work:film.work||null,things:pendingCount(id),
        fresh:latest&&latest.label!==film.seen&&viewing!==latest.label&&turnCutSeen(id)!==latest.label?versions.length:0,
        refused:{n:no.length,why:no[0]?.answer?.text||''},waiting:hush?.wait?0:cbWaiting(film).n,cuts:versions.length||(film.latest?1:0),bound:!!sid,
        old:latest&&viewing&&viewing!==latest.label?versions.findIndex(x=>x.label===viewing)+1:0,cast:hush?.cast?0:castDue(id),
        checking:!hush?.wait&&!!latest&&(!viewing||viewing===latest.label)&&latest.checking===true})
      if(!unsure)lastPick.current=pick
      return {pick,say:turnWords(pick?.kind==='stopped'?{...pick,door:!!account.open}:pick,s=>t(here(s))),target:no[0],readRefused:()=>{turnMarkRead(id,no[0]);bump()}}
    }
    // 「还没发」清单：每行缩图、一句话、× 删掉（走 removeThing：各处分身一起消失，原位出「已删掉 · 恢复」）。
    // 他自己打的、还没发的字算一条，只列出来（要改要删在输入口里）。
    function TurnList({film,close,send}){
      const [,bump]=React.useReducer(n=>n+1,0),[busy,lock]=useState(''),[stuck,fail]=useState(null),box=useRef()
      useEffect(()=>onPending(bump),[])
      useEffect(()=>{box.current?.focus({preventScroll:true})},[])
      const list=pending(film),own=pendingWords(film),kept=pendingKept(film),out=!!(kept.words||kept.notes)
      useEffect(()=>{if(!list.length&&!own&&!out)close()},[list.length,!!own,out])
      const off=async x=>{
        if(busy)return
        lock(x.key);fail(null)
        // Host or the box said no: nothing was deleted, the row is still here, and he is told.
        try{await removeThing(film,x.key)}catch(err){fail({err,x})}
        lock('')
      }
      return h('div',{ref:box,className:'cb-pop cb-turn-list',role:'dialog','aria-label':t('还没发给导演的'),tabIndex:-1,
          onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();close()}}},
        div('cb-line cb-turn-list-head',h('b',null,t('还没发给导演的')),span('cb-grow'),tool('close','关闭',close)),
        div('cb-turn-list-rows',list.map(x=>h('div',{className:'cb-line cb-turn-item'+(busy===x.key?' going':''),key:x.key},
          x.see?h('img',{src:x.see,alt:'',draggable:false,onError:e=>{e.target.style.visibility='hidden'}}):span('cb-turn-nopic'),
          cut(words(x.say)||t('意见')),span('cb-grow'),
          tool('close','删掉这条',()=>off(x),{disabled:!!busy}))),
          own&&h('div',{className:'cb-line cb-turn-item',key:'own'},span('cb-turn-nopic',icon('pen')),
            h('span',{className:'cb-turn-own'},h('b',null,t('你写的一段话')),cut(own))),
          // Not in the box: 去发送 brings out the director's column, where the card with these words and what to do is.
          out&&h('div',{className:'cb-line cb-turn-item',key:'kept'},span('cb-turn-nopic',icon('pen')),
            h('span',{className:'cb-turn-own'},h('b',null,t('没放进输入框的')),cut([kept.words,kept.notes&&t('{n} 条意见').replace('{n}',kept.notes)].filter(Boolean).join(' · '))))),
        stuck&&list.some(x=>x.key===stuck.x.key)&&failure(stuck.err,()=>off(stuck.x)),
        div('cb-line cb-turn-list-foot',span('cb-grow'),btn(t('去发送'),()=>{close();send()},'cb-turn-main')))
    }
    // 工具行下面的那一行。位置一直留着（空着也占这一行的高），所以它出现、换话、走掉，画面和胶片都不动。
    // over：还没有片、板子上摆着故事的时候（30-chat.js Void），这一行在板头下面，故事让出这一行的高。那时不说「说一句
    // 想拍什么」（他已经说过了），别的照说：发没发出去、导演做到哪了、你有几条还没发。
    // 放不下的时候换短句，不截断：先按长句量一次，装不下才换（.cb-turn-tight，样式在下面）；短句也装不下，「看看」先收起。
    function turnFit(pill){
      if(!pill)return
      pill.classList.remove('cb-turn-tight','cb-turn-least')
      // 按小数量：scrollWidth 是取整的，差半个像素也会出省略号。
      const wide=s=>pill.querySelector(s)?.getBoundingClientRect().width||0
      const tight=wide('.cb-turn-long')>wide('.cb-turn-text')+.05
      pill.classList.toggle('cb-turn-tight',tight)
      pill.classList.toggle('cb-turn-least',tight&&wide('.cb-turn-short')>wide('.cb-turn-say')+.05)
    }
    function TurnFit({long,short}){
      const at=useRef(),fit=()=>turnFit(at.current?.closest('.cb-turn-pill'))
      useLayoutEffect(fit)
      useLayoutEffect(()=>{
        const seen=new ResizeObserver(fit)
        seen.observe(at.current.closest('.cb-turn-row'))
        return ()=>seen.disconnect()
      },[])
      return group(h('span',{ref:at,className:'cb-turn-long'},long),h('span',{className:'cb-turn-short'},short))
    }
    function TurnLine({film,data,sid,viewing,refresh,goLatest,openNotes,openLamp,showChat,over}){
      // 一屏只说一件事（21-say.js）：气泡弹着、灯的清单或设定开着时，这一行不再说「等你回」「给你挑」（它们正在说）；
      // 「还没发」清单开着时，行上的「看看 / 去发送」让给清单里的那一个。
      const [list,setList]=useState(false),up=useAsking()
      useSayUp('unsent',list)
      const rule=sayNow({panel:sayPanel(up),bubble:up.bubble,turn:'waiting'})
      const turn=useTurn({film,data,sid,viewing,refresh,hush:{wait:!rule.turn,cast:!!up.cards||!!up.bubble||!!sayPanel(up)}}),{readRefused}=turn
      const pick=over&&turn.pick?.kind==='start'?null:turn.pick
      const said=pick&&turn.say,say=said?.short?{...said,text:h(TurnFit,{long:said.text,short:said.short})}:said
      const kind=pick?.kind||''
      const hasList=kind==='unsent'||!!pick?.left
      useEffect(()=>{if(!hasList)setList(false)},[hasList])
      const toSend=()=>{showChat?.();setTimeout(()=>turnToComposer(sid,true),60)}
      const toChat=()=>{showChat?.();setTimeout(turnChatBottom,120)}
      // 只在目标行真正出现后读掉这一条；关掉列表或切走就撤掉观察。
      const refused=()=>{
        const n=turn.target
        if(!n)return
        let watch
        openNotes?.(n.version,{id:n.id,at:n.answer.at,ref:el=>{
          watch?.disconnect();watch=null
          if(!el)return
          el.scrollIntoView({block:'center'})
          const observer=new IntersectionObserver(([e])=>{
            if(watch!==observer||!e.isIntersecting||!e.intersectionRatio||!el.isConnected||document.hidden)return
            observer.disconnect();watch=null;readRefused()
          },{threshold:[0,.5]})
          watch=observer;watch.observe(el)
        }})
      }
      const acts={login:()=>account.open?.(),chat:toChat,list:()=>setList(x=>!x),send:toSend,newcut:goLatest,lamp:openLamp,refused,cast:()=>openCast(film.id)}
      const shownActs=say?say.acts.filter(a=>acts[a.id]&&!(list&&kind==='unsent'&&a.id!=='newcut')):[]
      const body=say&&group(
        say.spin&&h('i',{className:'cb-turn-spin','aria-hidden':true}),
        say.ok&&icon('check'),
        h('span',{className:'cb-turn-text'},say.text),
        say.more&&(kind==='refused'||kind==='stopped')&&h('span',{className:'cb-turn-why'},kind==='refused'?'「'+say.more+'」':say.more))
      return h('div',{className:'cb-turn-row'+(over?' cb-turn-over':'')},
        list&&hasList&&h(TurnList,{film:film.id,close:()=>setList(false),send:toSend}),
        say&&h('div',{key:kind==='sent'||kind==='failed'?'send':kind,className:'cb-turn-pill'+(say.warn?' warn':'')+(say.ok?' ok':''),'data-kind':kind,role:'status'},
          say.go?btn(group(body,icon('next')),toChat,'cb-turn-go',{title:say.tip}):h('span',{className:'cb-turn-say'},body),
          shownActs.map(a=>btn(a.label,acts[a.id],'cb-turn-act'+(a.main?' cb-turn-main':''),{key:a.id,'aria-expanded':a.id==='list'?list:undefined}))))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 /* The row under the tools row: always 44 high, so the picture never moves when the line comes, changes or goes. */
 .cb-turn-row{position:relative;flex:none;display:flex;align-items:center;min-width:0;height:44px;padding:0 16px}
 /* The director's column as an open drawer lies over the end of this row, and with it over the button he needs. */
 .cb-split-drawer .cb-under>.cb-turn-row{transition:padding-right 240ms var(--curve)}
 .cb-split-open .cb-under>.cb-turn-row{padding-right:calc(var(--cb-chat-w) + 4px)}
 .cb-turn-pill{display:flex;align-items:center;gap:4px;min-width:0;max-width:100%;height:44px;padding:0 0 0 16px;border-radius:999px;background:var(--raise);
  color:var(--ink);font-size:14px;line-height:20px;animation:cb-turn-in 220ms var(--curve)}
 .cb-turn-pill.warn{background:color-mix(in srgb,var(--pink) 24%,var(--stage))}
 .cb-turn-pill.ok svg{flex:none;width:16px;height:16px;color:var(--blue)}
 .cb-turn-pill:not(:has(button)){padding-right:16px}
 .cb-turn-say,.cb-turn-pill .cb-turn-go{display:flex;align-items:center;gap:8px;min-width:0;flex:0 1 auto}
 .cb-turn-pill .cb-turn-go{height:44px;margin:0 0 0 -16px;padding:0 12px 0 16px;border-radius:999px;font-weight:400;text-align:left}
 .cb-turn-pill .cb-turn-go:hover{background-color:var(--raise-2)}
 .cb-turn-pill .cb-turn-go>svg:last-child{flex:none;width:14px;height:14px;color:var(--dim)}
 .cb-turn-text{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-weight:500}
 .cb-turn-pill:not(.cb-turn-tight) .cb-turn-short,.cb-turn-tight .cb-turn-long{display:none}
 .cb-turn-tight .cb-turn-text{flex:none}
 .cb-turn-pill.cb-turn-tight{gap:0;padding-left:12px}
 .cb-turn-pill.cb-turn-tight .cb-turn-act{padding:0 8px}
 .cb-turn-pill.cb-turn-least[data-kind=unsent] .cb-turn-act[aria-expanded]{display:none}
 .cb-turn-pill.cb-turn-least[data-kind=unsent] .cb-turn-main{margin-left:8px}
 .cb-turn-why{flex:0 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--sub)}
 /* 有原因跟在后面时，让的是原因，前面那句不截 */
 .cb-turn-pill:has(.cb-turn-why) .cb-turn-text{flex:none}
 /* Whole or not at all: what does not fit beside the first sentence goes to a second row, which is not shown. */
 .cb-turn-pill[data-kind=stopped] .cb-turn-say{flex-wrap:wrap;height:22px;line-height:22px;gap:0 8px;overflow:hidden}
 .cb-turn-pill[data-kind=stopped] .cb-turn-text{flex:0 1 auto;max-width:100%}
 .cb-turn-pill.cb-turn-least[data-kind=stopped] .cb-turn-act[aria-expanded]{display:none}
 .cb-turn-pill .cb-turn-act{flex:none;height:44px;border:4px solid transparent;background-clip:padding-box;padding:0 12px;border-radius:999px;font-size:13px;font-weight:600;color:var(--ink);white-space:nowrap;background:var(--raise-2)}
 .cb-turn-pill .cb-turn-act:hover{filter:brightness(1.15)}
 .cb-turn-pill .cb-turn-act.cb-turn-main,.cb-turn-list .cb-turn-main{background-color:var(--ink);color:var(--stage)}
 .cb-turn-pill .cb-turn-act+.cb-turn-act{margin-left:2px}
 .cb-turn-pill .cb-turn-act:first-of-type{margin-left:6px}
 /* 还没有片、板子上是故事：这一行在板头下面，故事往下让 44 */
 .cb-turn-row.cb-turn-over{position:absolute;z-index:3;left:0;right:0;top:64px;padding-top:0}
 .cb-view:has(>.cb-turn-over)>.cb-story{padding-top:44px}
 .cb-turn-over .cb-turn-list{bottom:auto;top:calc(100% + 2px)}
 /* 取景框里的同一句 */
 .cb-void-say p.cb-turn-void{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap}
 .cb-void-say p.cb-turn-void>svg{flex:none;width:16px;height:16px;color:var(--blue)}
 .cb-void-say p.cb-turn-void[data-kind=stopped]{color:var(--ink)}
 .cb-void-say p.cb-turn-more{color:var(--sub)}
 /* 转动的小记号：导演在做 */
 .cb-turn-spin{flex:none;width:14px;height:14px;border-radius:50%;border:2px solid color-mix(in srgb,var(--focus) 28%,transparent);border-top-color:var(--focus);
  animation:cb-turn-spin 900ms linear infinite}
 @keyframes cb-turn-spin{to{rotate:360deg}}
 @keyframes cb-turn-in{from{opacity:0;translate:0 4px}}
 /* 「还没发」清单：从这一行往上开，不动别的 */
 .cb-turn-list{left:12px;bottom:calc(100% + 2px);width:min(calc(100% - 24px),384px);max-height:min(60vh,420px);display:flex;flex-direction:column;padding:12px;
  outline:none;animation:cb-turn-in 200ms var(--curve)}
 .cb-turn-list>.cb-notice{position:static;flex:none;align-self:stretch;translate:none;margin:8px 0 0;max-width:none}
 .cb-turn-list-head b{font-size:14px;font-weight:600}
 .cb-turn-list-say{margin:2px 0 8px;font-size:13px;line-height:19px;color:var(--sub)}
 .cb-turn-list-rows{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:2px}
 .cb-turn-item{gap:10px;min-height:52px;padding:4px 0 4px 4px;border-radius:8px;font-size:14px}
 .cb-turn-item.going{opacity:.4}
 .cb-turn-item img,.cb-turn-nopic{flex:none;width:64px;height:40px;border-radius:4px;object-fit:cover;background:var(--well)}
 .cb-turn-nopic{display:flex;align-items:center;justify-content:center;color:var(--dim)}
 .cb-turn-nopic svg{width:16px;height:16px}
 .cb-turn-own{display:flex;flex-direction:column;min-width:0}
 .cb-turn-own b{font-size:13px;font-weight:500;color:var(--sub)}
 .cb-turn-item .cb-tool{flex:none;border-radius:50%;color:var(--sub)}
 .cb-turn-item .cb-tool:hover{background-color:var(--raise-2);color:var(--ink)}
 .cb-turn-list-foot{margin-top:8px}
 .cb-turn-list .cb-turn-main{height:36px;padding:0 16px;border-radius:999px;font-size:14px;font-weight:600}
 /* 「意见」里：导演没改成 */
 .cb-note.cb-note-no{flex-wrap:wrap;row-gap:2px}
 .cb-note-state{flex:none;padding:1px 8px;border-radius:999px;background:color-mix(in srgb,var(--pink) 24%,var(--panel));font-size:13px;line-height:18px;font-weight:600;white-space:nowrap}
 .cb-note-why{flex:1 0 100%;padding:0 4px 4px;font-size:13px;line-height:19px;color:var(--sub);user-select:text}
 /* 片栏：正在做的那部片，日期那一行换成「导演在做」 */
 .cb-rail-when.doing{color:var(--focus)}
 @media(prefers-reduced-motion:reduce){.cb-turn-pill,.cb-turn-list{animation:none}.cb-turn-spin{animation-duration:2.4s}}
}`)
    // ------------------------------------------------------------------ what the director says, in the owner's words
    // (UX-PLAN-1220) One thing the director said is one of four kinds, and each kind says what it wants of him:
    //   done  导演改好了      already in the film: 行 / 不行，我来圈
    //   no    导演没改成      his note came back not done (the receipt says not_fixed): 知道了 / 再说一句
    //   plan  导演想这样改    not done yet: 要 / 不要
    //   ask   导演问你        pick one
    //   chose 导演先替你选了  he did not wait; it can be changed
    //   tell  导演说一声      nothing to press but 知道了
    // The lamp's number, the cover's number and the yellow dots count one thing only: what still waits on his answer.
    // Looking at something never changes the number; answering it does. Host counts with the same rule
    // (host/inbox.js awaitsReply; test/said.test.js holds the two together item by item).
    // Pure rules first: test/said.test.js reads them out of this file.
    function saidKind(item){
      const k=item?.kind
      if(k==='idea')return 'plan'
      // 没改成 only by the receipt on his note (Host: item.verdict), never by what the reply says; any other receipt is done.
      if(k==='reply'&&item.verdict==='not_fixed')return 'no'
      if(k==='reply'||k==='changed')return 'done'
      if(k==='ask')return item.state==='assumed'?'chose':'ask'
      return 'tell'
    }
    const SAID_TAG={done:'导演改好了',no:'导演没改成',plan:'导演想这样改',ask:'导演问你',chose:'导演先替你选了',tell:'导演说一声'}
    // Two sentences about one thing, worded a little differently: most of the shorter one's pairs of letters are in the other.
    function sameWords(a,b){
      const pairs=x=>{const c=[...String(x||'').replace(/[\s\p{P}\p{S}]/gu,'')];return new Set(c.slice(1).map((v,i)=>c[i]+v))}
      const [x,y]=[pairs(a),pairs(b)].sort((m,n)=>m.size-n.size)
      return x.size>0&&[...x].filter(v=>y.has(v)).length/x.size>=.6
    }
    // Still waits on his answer: 要 / 不要, 行 / 不行, or a pick. A telling (open) and a choice made for him do not, nor does
    // a change on a cut that a newer one has replaced (Host: item.passedBy), nor a service that turned the director away
    // (Host: item.trouble): the models panel solves that, not an answer of his.
    function awaitsReply(item){return !!item&&item.state==='new'&&item.kind!=='open'&&!item.passedBy&&!item.trouble}
    // Where it lies in the list. `mark` is 20-lamp.js markState; `unread` = not seen yet, or first seen on this visit.
    // `old`: it is about a cut before the newest. What he was only told about an old cut goes with the past, folded (a film
    // on its ninth cut had 55 rows open); what still waits on his answer never does, whichever cut it is about.
    function saidPile(item,mark,unread,old){
      if(mark==='pending')return 'unsent'
      if(awaitsReply(item))return 'wait'
      if(item.trouble&&item.state==='new')return 'tell' // whichever cut it is about: it is still broken
      if((item.state==='new'||item.state==='assumed')&&unread)return old?'past':'tell'
      return 'past'
    }
    // The status word. `fixed` = the cut the director answered his sent answer in (fixedIn), if any.
    function markWord(item,mark,fixed){
      const k=item?.kind
      if(mark==='pending')return '还没发'
      if(mark==='assumed')return '导演先替你选了'
      if(mark==='used')return k==='idea'||k==='ask'?(fixed?'改好了':'已发'):k==='open'||saidKind(item)==='no'?'知道了':'你说行'
      if(mark==='unused')return k==='idea'?'没要':k==='reply'||k==='changed'?'你说不行':''
      return ''
    }
    // 改好了: his answer to an idea / a question went out as a note, and the director answered that note in a cut.
    function fixedIn(item,notes){
      if(!item||(item.kind!=='idea'&&item.kind!=='ask'))return null
      const n=(notes||[]).find(n=>n&&n.decision?.id===item.id&&n.decision?.version===item.version)
      if(!n)return null
      const last=[...(n.thread||[])].reverse().find(e=>e&&e.answer&&e.answer.version)
      return last?.answer.version||n.answer?.version||null
    }
    // A group of the list: which cut it is, and when.
    function versionTitle(label,versions,stamp,t){
      const i=versions.findIndex(v=>v.label===label),n=versions.length
      const which=i===n-1?'最新这一版':i===n-2?'上一版':'更早'
      return t(which)+(i>=0&&versions[i].at?' · '+stamp(versions[i].at):'')
    }
    // 「第 3 版」: a cut by its place among the film's cuts (the label v7 is the director's), 最新 and 定稿 said in words.
    function versionName(label,versions,final,t){
      const i=versions.findIndex(v=>v.label===label)
      if(i<0)return t('这一版')
      return t('第 {n} 版').replace('{n}',i+1)+(i===versions.length-1?t('（最新）'):'')+(final===label?t('（定稿）'):'')
    }
    // A reply from the director does not displace the owner's last circle. Do not carry
    // the original kind (e.g. changed text), picture or coordinates across cuts.
    function noteRound(n){
      const index=n.thread?.findLastIndex(m=>m?.by==='owner')??-1
      if(index<0)return n
      const m=n.thread[index],version=m.version||n.version,same=version===n.version
      return {kind:'frame',version,index,comment:m.text??m.comment,image:m.image,
        frame:m.frame??(same?n.frame:undefined),shot:m.shot||(same?n.shot:undefined)}
    }
    // The name one thing of his carries, on its chip in the composer and on its row under 意见: what it is and what is in
    // it, so two of them never read the same. His own sentence first; a changed line says old → new; a look-back point and
    // a wordless circle say which shot and when.
    function noteName(n,shots,fps,t){
      n=noteRound(n)
      const short=(s,max)=>{const a=[...String(s??'').replace(/\s+/g,' ').trim()];return a.length>max?a.slice(0,max-1).join('')+'…':a.join('')}
      if(n.decision?.final!=null)return t('定稿')
      if(n.kind==='text'&&n.text){
        // Both too long to show whole: start where they part (two characters of lead-in), so the name shows what changed.
        const a=[...String(n.text.from??n.text.was??'').trim()],b=[...String(n.text.to??'').trim()]
        let same=0
        while(same<a.length&&same<b.length&&a[same]===b[same])same++
        const from=a.length>8&&b.length>8?Math.max(0,Math.min(same-2,Math.min(a.length,b.length)-4)):0
        const part=x=>(from>0?'…':'')+short(x.slice(from).join(''),8)
        return t('改字：')+'「'+part(a)+' → '+(b.length?part(b):t('（删掉）'))+'」'
      }
      // A 设定 he settled: the host writes this sentence for the director (认定「名」：就是第 N 张); on the board the word is 设定.
      const set=/^认定「(.+)」：就是第 (\d+) 张$/.exec(String(n.comment||'').trim())
      if(set)return t('设定「{name}」：用第 {n} 张').replace('{name}',short(set[1],12)).replace('{n}',set[2])
      const said=short(n.comment,40)
      if(said)return said
      const pad=x=>String(x).padStart(2,'0'),sec=Number.isFinite(n.frame)&&fps?Math.floor(n.frame/fps):null
      const clock=sec==null?'':pad(Math.floor(sec/60))+':'+pad(sec%60)
      const i=Number.isInteger(n.shot?.index)?n.shot.index-1:Number.isFinite(n.frame)?(shots||[]).findIndex(s=>s.start<=n.frame&&s.end>n.frame):-1
      const where=[i>=0?t('第 {n} 个镜头').replace('{n}',i+1):'',clock].filter(Boolean).join(' ')
      if(n.kind==='mark')return t('回看点：')+where+t(' 这里')
      if(where&&(n.kind==='frame'||n.image))return t('圈了一处：')+where
      return t('意见')
    }
    // The bubble is one bar of a fixed height, and it never touches the picture: it lies in the empty strip over the
    // picture when that is high enough, else in the 现在 row under it, whose room is always kept (18-turn.js).
    // Rects in, the bar's place in the view out.
    const ASK_TOP=48,ASK_ROW=44
    function bubblePlace(view,head,film,row){
      const gap=film?film.top-head.bottom:0
      if(gap>=ASK_TOP+8||!row)return {at:'top',left:10,right:10,top:Math.round(head.bottom-view.top+Math.max(0,gap-ASK_TOP)/2),height:ASK_TOP}
      return {at:'row',left:Math.round(Math.max(16,row.left-view.left)),right:Math.round(view.right-row.right+16),top:Math.round(row.bottom-view.top-ASK_ROW),height:ASK_ROW}
    }
    // What comes up by itself first, when both the bubble and the 设定 panel have something new. Each says what it would
    // put up: 'wait' (still asking Host), false, true, and for the bubble 'nod' (a question the director is stopped at).
    // One left out is not on this screen. Nobody goes before both are known, so the order never hangs on which answer came
    // back sooner: a question he must answer, then a 设定 to pick, then the rest of what the director said.
    function askFirst({cards,bubble}){
      if(cards==='wait'||bubble==='wait')return null
      return bubble==='nod'?'bubble':cards?'cards':bubble?'bubble':null
    }
    // ---- end of the pure rules

    // The one sentence for everything that only went into the composer: nothing has reached the director yet.
    const SAY_QUEUED='记下了，还没发给导演'
    // A sentence said in place right after a press (and an optional 撤销 beside it). It takes its own line and fades by
    // itself; the pointer resting on it holds it. `gone` is called when it has faded.
    function Told({text,undo,gone,stay,ms}){
      const [held,hold]=useState(false)
      // While it is up (the few seconds of it; not one that stays for as long as the thing is unsent) nothing else on the
      // board speaks over it: the bubble does not pop, no first-time note (21-say.js).
      useSayUp('told',!stay)
      useEffect(()=>{
        if(stay||held||!gone)return
        const timer=setTimeout(gone,ms||(undo?7000:4000))
        return ()=>clearTimeout(timer)
      },[held,stay,text])
      return h('span',{className:'cb-told',role:'status',onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false)},
        icon('check'),span('cb-told-words',t(text)),undo&&btn(t('撤销'),undo,'cb-told-undo'))
    }
    // For any part whose press only put something into the composer: h(SaidQueued,{gone}) where the press happened.
    function SaidQueued(props){return h(Told,{text:SAY_QUEUED,...props})}
    // 原位那句话跟着这件事现在真到哪了走（30-chat.js thingLive），不记在各处自己的状态里：
    //   条在输入口里 →「记下了，还没发给导演」；宿主收下了、还排着 →「排在导演手头这件事后面」；到了 →「已发给导演」；
    //   条被手删了 / 从队列里撤下了 → ''：调用方画回原来的问句和按钮（恢复后条回来，这句话也就回来）。
    // 用法：const at=useThingLive(sid,{key}|{source})；at==='unsent'||at==='queued' ? h(SaidLive,{at}) : …原来的…
    // 只要一句字的地方（菜单里的小字）：saidLive(at)。
    function saidLive(at){return at==='unsent'?SAY_QUEUED:at==='queued'?'排在导演手头这件事后面':at==='sent'?'已发给导演':''}
    function useThingLive(sid,what){
      const last=useRef({key:'',source:''})
      useChipRev(sid);useThings(null)
      // 记住这一处的条叫什么：它离开输入口之后（发出、排队）还要认得它。换了一处（key 变了）就忘掉。
      const key=what?.key||'',c=sid&&key?chipAt(sid,key):null
      if(last.current.key!==key)last.current={key,source:''}
      if(c)last.current.source=c.source
      return thingLive(sid,{key,source:what?.source||last.current.source})
    }
    function SaidLive({at,...props}){const text=saidLive(at);return text?h(Told,{text,stay:true,...props}):null}
    // The props of a control that carries no words: a tip the moment the pointer rests on it, and its name for a reader.
    // at: 'left' | 'right' (the tip keeps to that edge of the control, for controls at the board's ends) | 'up'.
    // A first-time note (17-guide.js) of somebody else's is on the page: nothing of ours pops up next to it. `mine`: our own keys.
    // The notes are offered by the shell a moment after the board mounts, so for the first half second nothing of ours pops either
    // (else the 设定 panel was already up when 「片子好了…」 came to stand beside it).
    function useOtherTip(mine){
      const [,paint]=React.useReducer(n=>n+1,0),[settled,setSettled]=useState(false)
      useEffect(()=>{
        tipHub.subs.add(paint)
        const id=setTimeout(()=>setSettled(true),500)
        return ()=>{tipHub.subs.delete(paint);clearTimeout(id)}
      },[])
      const cur=tipHub.state.cur
      return !settled||!!cur&&!mine.includes(cur)
    }
    const tipOf=(text,at)=>({title:null,'data-tip':text,'aria-label':text,...(at?{'data-tip-at':at}:{})})
    const tip=(label,at)=>tipOf(t(label),at)
    // One question on the board at a time. The lamp's bubble and the 设定 panel each say when they are up; the other
    // waits (it stays counted in the lamp's number / on the 设定 entry) and comes when the first has gone.
    const askingNow={bubble:false,cards:false},askingWatch=new Set()
    function setAsking(who,on){
      if(askingNow[who]===!!on)return
      askingNow[who]=!!on
      askingWatch.forEach(fn=>fn())
    }
    const askNext=new Map()
    function setAskNext(film,who,what){
      const was=askNext.get(film)||{}
      if(was[who]===what)return
      askNext.set(film,{...was,[who]:what})
      askingWatch.forEach(fn=>fn())
    }
    const askTurn=film=>askFirst(askNext.get(film)||{})
    function useAsking(){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>{askingWatch.add(bump);return ()=>{askingWatch.delete(bump)}},[])
      return askingNow
    }
    // How many things wait on his answer in a film: the open film's lamp says it the moment it knows (so the cover and the
    // lamp are the same number at any time); every other film reads what the list brought (Host, same rule).
    // For 「现在轮到谁」 and the rail: cbWaiting(film) → {n, nod}; useWaiting() redraws when the open film's number changes.
    const waitingNow=new Map(),waitingWatch=new Set()
    function setWaiting(filmId,n,nod){
      const was=waitingNow.get(filmId)
      if(n==null){if(!was)return;waitingNow.delete(filmId)}
      else{if(was&&was.n===n&&was.nod===!!nod)return;waitingNow.set(filmId,{n,nod:!!nod})}
      waitingWatch.forEach(fn=>fn())
    }
    function cbWaiting(film){
      const live=film&&waitingNow.get(film.id)
      if(live)return live
      const nod=film?.counts?.mustNod||0
      return {n:film?.counts?.lamp||nod,nod:nod>0}
    }
    function useWaiting(){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>{waitingWatch.add(bump);return ()=>{waitingWatch.delete(bump)}},[])
    }
    STYLES.push(`
 .cb-told{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 4px;font-size:14px;line-height:20px;color:var(--sub);
  animation:cb-told-in 200ms var(--curve)}
 .cb-told>svg{flex:none;width:15px;height:15px;color:var(--ink)}
 .cb-told-words{min-width:0}
 .cb-view .cb-told .cb-told-undo,.cb-told .cb-told-undo{flex:none;height:28px;min-height:0;padding:0 8px;border:0;border-radius:999px;background:transparent;
  color:var(--ink);font-size:14px;font-weight:500}
 .cb-view .cb-told .cb-told-undo:hover,.cb-told .cb-told-undo:hover{background:var(--raise-2)}
 @keyframes cb-told-in{from{opacity:0;transform:translateY(3px)}}
 /* A word tag: which of the four kinds this is. */
 .cb-kind{flex:none;display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;background:var(--raise-2);color:var(--sub);
  font-size:13px;line-height:22px;font-weight:600;white-space:nowrap}
 .cb-kind[data-kind=no]{background:color-mix(in srgb,var(--pink) 24%,transparent);color:var(--ink)}
 .cb-kind[data-kind=done]{background:var(--raise-2);color:var(--ink)}
 .cb-kind[data-kind=plan],.cb-kind[data-kind=ask]{background:color-mix(in srgb,var(--lamp) 22%,transparent);color:var(--lamp)}
 /* A hover tip that comes at once (the browser's own title waits a second and a half). */
 :where(.cb-view [data-tip]){position:relative}
 .cb-view [data-tip]::after{content:attr(data-tip);position:absolute;z-index:9;left:50%;top:calc(100% + 6px);translate:-50% 0;padding:6px 10px;border-radius:8px;
  background:var(--chip,#2D2D32);color:var(--ink);font:500 13px/18px system-ui;white-space:nowrap;pointer-events:none;opacity:0;
  box-shadow:0 0 0 1px var(--hair),0 6px 16px rgba(0,0,0,.4);transition:opacity 120ms 80ms}
 .cb-view [data-tip]:is(:hover,:focus-visible)::after{opacity:1}
 .cb-view [data-tip][aria-expanded=true]:not(.cb-split-railbtn)::after{display:none}
 .cb-view .cb-version .cb-version-n{font-weight:600;white-space:nowrap}
 .cb-view .cb-version>.cut::before{content:'· ';color:var(--dim)}
 /* the cuts scroll; 下载 / 设为定稿 stay in sight under them however many cuts there are */
 .cb-view .cb-stack.cb-versions{display:flex;flex-direction:column;overflow:hidden}
 .cb-versions>.cb-line,.cb-versions-acts{flex:none}
 .cb-versions-list{flex:1 1 auto;min-height:0;overflow-y:auto;scrollbar-color:var(--raise-2) transparent}
 .cb-final-tag{display:inline-block;margin-left:8px;padding:0 7px;border-radius:999px;background:color-mix(in srgb,#45E08A 26%,var(--raise));color:var(--ink);font-size:13px;line-height:18px;font-weight:600;white-space:nowrap;vertical-align:1px}
 .cb-final-tag.unsent{background:var(--raise-2);color:var(--sub)}
 .cb-version-cover{position:relative;flex:none;display:flex}
 .cb-version-cover>.cb-final-tag{position:absolute;left:50%;bottom:-7px;translate:-50% 0;margin:0;padding:0 4px;font-size:13px;line-height:16px;background:#2E9D62;color:#fff}
 .cb-versions-acts{display:flex;flex-direction:column;gap:4px;margin-top:8px;padding-top:8px;border-top:1px solid var(--hair)}
 .cb-view .cb-versions-act{display:flex;align-items:center;justify-content:flex-start;gap:10px;width:100%;height:auto;min-height:52px;padding:6px 10px;border-radius:12px;text-align:left;color:var(--ink);text-decoration:none}
 .cb-view .cb-versions-act:not(:disabled):hover{background:var(--raise-2)}
 .cb-versions-act>svg{flex:none;width:20px;height:20px;color:var(--sub)}
 .cb-versions-act .cb-copy{font-size:13px;line-height:18px;color:var(--sub);font-weight:400}
 .cb-versions-act .cb-copy b{display:block;font-size:14px;line-height:20px;font-weight:600;color:var(--ink)}
 .cb-view .cb-tools [data-tip]::after{top:auto;bottom:calc(100% + 6px)}
 /* An empty film: a greyed control still says why. Its whole group is dimmed (80-css), which would dim the tip with it, so
    while the pointer rests on one the dimming moves from the group onto its parts and the tip reads at full strength. */
 .cb-void :is(.cb-tools .cb-group,.cb-deck):has(>[data-tip]:hover){opacity:1}
 .cb-void .cb-tools .cb-group:has(>[data-tip]:hover){background-color:color-mix(in srgb,var(--raise) 40%,transparent)}
 .cb-void :is(.cb-tools .cb-group,.cb-deck):has(>[data-tip]:hover)>:not(:hover){opacity:.2}
 .cb-void :is(.cb-tools .cb-group,.cb-deck)>[data-tip]:disabled:hover{opacity:1;color:color-mix(in srgb,var(--ink) 20%,transparent)}
 .cb-void .cb-deck>.cb-play[data-tip]:disabled:hover{background-color:color-mix(in srgb,var(--ink) 20%,transparent);color:color-mix(in srgb,var(--stage) 50%,transparent);box-shadow:none}
 .cb-view .cb-say-redo{pointer-events:none;border-radius:16px;background:var(--lamp);color:var(--black);font-weight:600}
 .cb-view [data-tip][data-tip-at=left]::after{left:auto;right:0;translate:0 0}
 .cb-view [data-tip][data-tip-at=right]::after{left:0;translate:0 0}
 .cb-view [data-tip][data-tip-at=up]::after{top:auto;bottom:calc(100% + 6px)}
`)
    // ------------------------------------------------------------------ lamp
    const lampWords={
      '去看模型':'Check models','下一件':'Next',
      '出图现在用不了，这一处还没改成。':'Pictures can’t be made right now, so this one isn’t changed yet.',
      '出视频现在用不了，这一处还没改成。':'Clips can’t be made right now, so this one isn’t changed yet.',
      '配音现在用不了，这一处还没改成。':'Voices can’t be made right now, so this one isn’t changed yet.',
      '配乐现在用不了，这一处还没改成。':'Music can’t be made right now, so this one isn’t changed yet.',
      '导演用的一个模型现在用不了，这一处还没改成。':'A model the director uses isn’t working right now, so this one isn’t changed yet.'
    }
    Object.assign(en,lampWords)
    Object.assign(zh,Object.fromEntries(Object.keys(lampWords).map(k=>[k,k])))
    // Everything the director says on his own (ideas, questions, replies) comes out of one lamp at the right end
    // of the head. Host keeps the inbox, what he has seen, his answers and the quiet switch.
    const pic=src=>/^\/api\//.test(src)?new URL(src.slice(1),document.baseURI).href:src
    // A picture that cannot load falls back to the shot it is about; with nothing to fall back to it stays a dark tile.
    const picture=(src,spare)=>h('img',{src,alt:'',onError:e=>{
      const el=e.currentTarget
      if(spare&&el.src!==spare)el.src=spare;else el.style.visibility='hidden'
    }})
    const seeOf=src=>src&&String(src).replace(/^.*?api\/clapperboard\./,'')
    const calm=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
    // 灯的气泡盖住认定卡该弹的位置（25-cards.js）：气泡一上一下，等着的卡立刻知道——它自己订阅这里，不等 10s 轮询。
    const bubbleWatch=new Set()
    function watchBubble(fn){bubbleWatch.add(fn);return ()=>bubbleWatch.delete(fn)}
    // A clip plays muted on a loop; with less motion asked for it holds its first frame. A clip that will not load
    // falls back to the shot like a picture does.
    function Media({src,kind,spare}){
      const [broken,setBroken]=useState(false)
      if(kind!=='video')return picture(src,spare)
      if(broken)return picture(spare,null)
      return h('video',{src,muted:true,loop:true,playsInline:true,autoPlay:!calm(),preload:'auto',
        ref:el=>{if(el)el.muted=true},onError:()=>setBroken(true)})
    }
    // Writing means a caret in a box that already has words: DSH parks the caret in an empty composer on its own.
    function typingNow(){
      const a=document.activeElement
      if(!a||!(a.isContentEditable||a.matches('textarea,input:not([type=range])')))return false
      return !!String(a.isContentEditable?a.textContent:a.value).trim()
    }
    // Sent once: not a draft, or the director has answered it (a follow-up he has not sent yet makes it a draft again).
    function noteWentOut(n){return !!n&&(n.state!=='draft'||!!n.answer||(n.thread||[]).some(e=>e&&e.answer))}
    // The note an inbox item's answer is kept as.
    function answerNote(item,notes){return (notes||[]).findLast(n=>n&&n.decision?.id===item.id&&n.decision?.version===item.version)}
    function expectedAnswer(item,notes){
      const n=answerNote(item,notes)
      return n?.state==='draft'&&!noteWentOut(n)?{id:n.id,rev:n.rev||0}:null
    }
    function answerPreview(film,n,item){
      const {round=1,optionId,answer}=n.decision
      const q=(item?.round||1)===round?item:item?.pastRounds?.find(r=>r.round===round)
      const idea=q?.kind==='idea'
      const option=optionId?q?.options?.find(o=>o.optionId===optionId):idea?q.options[Number(answer)]:q?.options?.find(o=>o.label===answer)
      const shot=option?.shot||q?.at?.shot
      const see=option?.kind==='video'?shot&&rel('thumb',{film,version:option?.version||n.version,shot}):seeOf(option?.src)
      return {r:{kind:'note',film,id:n.id,rev:n.rev,decisionAt:n.decisionAt||n.created,version:n.version,
        ...(idea?{shot}:{q:words(q?.q)}),words:words(n.comment),see:[see].filter(Boolean)},label:words(idea?q.q||n.comment:answer)}
    }
    async function rebuiltAnswer(film,n){
      const item=(await request('inbox',{film})).items.find(x=>x.id===n.decision.id&&x.version===n.version)
      return answerPreview(film,n,item)
    }
    // What an inbox item's mark says: used (✓ 用了), pending (待发), unused (没采纳), assumed (先这样做了) or ''.
    // 试试 on an idea and a pick on an ask both write their answer as a draft note and only put a chip in the composer;
    // until that note went out with his message (or Host says it did: stuck) the mark is 待发, exactly when 撤回 is
    // offered. changed / open / reply are recorded by Host on the press itself (ack, pass), no draft on the way.
    // `chipped` (default true) is whether that draft note's chip is still somewhere he can send it from (30-chat.js thingState
    // is not 'out'): without it the answer is not 还没发 any more — Lamp shows the item as never answered.
    function markState(item,notes,stuck,chipped=true){
      if(!item)return ''
      const s=item.state
      if(s!=='used')return s==='unused'||s==='assumed'?s:''
      if((item.kind==='idea'||item.kind==='ask')&&!stuck&&!noteWentOut(answerNote(item,notes)))return chipped?'pending':''
      return 'used'
    }
    function clearAnswer(film,version,id,noteId,decisionAt,rev){
      return post('decide.clear',{film,version,id,noteId,decisionAt,rev})
    }
    // 别处要把这部片的灯打开（「现在」那一行「导演有 N 件事等你回」的「看看」）：已经开着就不动。
    const lampDoors=new Map()
    function openLamp(filmId){lampDoors.get(filmId)?.()}
    function Lamp({data,sid,still,playing,cover,aside,refresh,again,fail,report,label,switchTo,atWork}){
      const {film,versions,notes}=data,id=film.id
      const [box,setBox]=useState(),[bubble,setBubble]=useState(null),[going,setGoing]=useState(false)
      const [held,setHeld]=useState(()=>new Set()),[stuck,setStuck]=useState(()=>new Set()),[changing,setChanging]=useState(null)
      const [typing,setTyping]=useState(typingNow),[working,setWorking]=useState(false)
      // The composer's chips are not React state here: subscribe so the mark and the 撤回 finish see a chip deleted by
      // hand (or a send taking it) without waiting for a poll. Viewer subscribes too; the extra listener is harmless.
      useChipRev(sid)
      const ticket=useRef(0),offered=useRef(new Set()),answered=useRef(false)
      const [open,setOpen]=useState(false),[unfold,setUnfold]=useState(null),me=useRef()
      const door=useRef()
      door.current=()=>{if(!open)lamp()}
      useEffect(()=>{const f=()=>door.current();lampDoors.set(id,f);return ()=>{if(lampDoors.get(id)===f)lampDoors.delete(id)}},[id])
      // The sentence said in place after a press: {id,key,where:'bubble'|'row',text,undo}. `pinned` keeps a row he has just
      // answered in the pile it was in while the list stays open (nothing moves under his eyes); 以前的 starts folded.
      const [told,setTold]=useState(null),pinned=useRef(new Map()),[pastOpen,setPastOpen]=useState(false)
      const asking=useAsking(),otherTip=useOtherTip([]),panel=sayPanel(asking)
      useSayUp('inbox',open)
      const boxNow=useRef()
      // force: 刚做过操作（标记看过、已答/忽略之后的刷新）传 true——无论回包是否和上次相同都收下；轮询/挂载不传，
      // 逐字段一样就保住旧 box（不 setState）。
      async function load(force){
        const token=++ticket.current
        try{
          const next=await request('inbox',{film:id})
          if(token!==ticket.current||(!force&&pollSame(boxNow.current,next)))return
          boxNow.current=next;setBox(next)
        }catch{}
      }
      boxNow.current=box
      useEffect(()=>{load()},[id])
      useFilmPoll(load)
      useEffect(()=>{
        // DSH's composer edits the page itself and sends no input event (only beforeinput and keys), so look again
        // after anything that can change what he is writing, once the change has landed.
        const later=()=>setTimeout(()=>setTyping(typingNow()))
        const on=['focusin','focusout','input','beforeinput','keyup','compositionend','paste','cut','drop']
        on.forEach(e=>document.addEventListener(e,later,true))
        return ()=>on.forEach(e=>document.removeEventListener(e,later,true))
      },[])
      // 这一页刚删了 / 恢复了一件事（30-chat.js forgetThings）：马上问后台；后台回话之前，回答正在「已删掉 · 恢复」里的
      // 那一条先照没答过的样子显示，不等轮询。
      useThings(e=>{if(e.film===id&&e.type!=='busy')load(true)})
      const goneAnswer=i=>i.state==='used'&&(i.kind==='idea'||i.kind==='ask')&&noteHidden(answerNote(i,knownNotes.get(id))?.id)
      // 答过、还是草稿、可它的条哪个输入口里都没有（升级前留下的、别处清掉的）：这样的回答发不出去，也没有别的地方能把它
      // 加回来。照没答过显示——「试试」是同一份草稿带着条回来（后台原地再认一次），「不用」就是不用。不标「还没发」。
      const strandedAnswer=i=>{
        if(i.state!=='used'||(i.kind!=='idea'&&i.kind!=='ask')||stuck.has(keyOf(i)))return false
        const n=answerNote(i,notes)
        return !!n&&!noteWentOut(n)&&thingState(sid,n,data.composing)==='out'
      }
      const items=(box?.items||[]).filter(i=>i.state!=='withdrawn').map(i=>goneAnswer(i)||strandedAnswer(i)?{...i,state:'new'}:i)
      // One rule for the lamp's number, the cover's number and the yellow dots: what still waits on his answer
      // (19-said.js awaitsReply; Host counts the same way). Seeing an item does not change it; answering does.
      // `unread` (not seen yet, or first seen on this visit) only decides what pops by itself and what lies under 告诉你一声的.
      const unread=i=>!i.seen||held.has(keyOf(i))
      const waiting=items.filter(awaitsReply)
      const queue=[...waiting.filter(i=>i.mustNod),...waiting.filter(i=>!i.mustNod)]
      const lit=queue.length>0,nod=queue.some(i=>i.mustNod)
      // Something he was only told and has not looked at: a quiet dot on the lamp, no number.
      const news=!lit&&items.some(i=>!awaitsReply(i)&&(i.state==='new'||i.state==='assumed')&&!i.seen)
      // The cover of this film on the rail reads this very number (cbWaiting), so the two are equal at any time.
      useEffect(()=>{if(box)setWaiting(id,queue.length,nod)},[id,!!box,queue.length,nod])
      useEffect(()=>()=>setWaiting(id,null),[id])
      let at=bubble?queue.findIndex(i=>keyOf(i)===bubble.id):-1
      if(bubble&&at<0&&queue.length)at=Math.min(bubble.at,queue.length-1)
      const shown=at>=0?queue[at]:null
      useEffect(()=>{if(bubble&&!shown)setBubble(null)},[bubble,shown])
      // Tell the cards whether the bubble is up: it may open only once the bubble has gone (25-cards.js watchBubble).
      const bubbleUp=!!shown
      useEffect(()=>{bubbleWatch.forEach(fn=>fn(bubbleUp));setAsking('bubble',bubbleUp)},[bubbleUp])
      useEffect(()=>()=>setAsking('bubble',false),[])
      // The bar never lies over the picture and never moves it: 19-said.js bubblePlace says where there is room.
      const popUp=!!shown||told?.where==='bubble',[place,setPlace]=useState(null)
      useLayoutEffect(()=>{
        const view=me.current?.closest('.cb-view')
        if(!popUp||!view)return
        const parts=[view,...['.cb-head','.cb-stage','.cb-turn-row'].map(s=>view.querySelector(s))]
        const fit=()=>{
          const next=bubblePlace(...parts.map(el=>el?.getBoundingClientRect()))
          setPlace(was=>was&&Object.keys(next).every(k=>was[k]===next[k])?was:next)
        }
        fit()
        const watch=new ResizeObserver(fit)
        parts.forEach(el=>el&&watch.observe(el))
        return ()=>watch.disconnect()
      },[popUp])
      // The same rule on the filmstrip: a yellow dot on every shot something fresh is about; the bubble's shot is outlined.
      const spots=waiting.filter(i=>i.at?.shot).map(i=>i.version+'/'+i.at.shot).join(' ')
      const pin=shown?.at?.shot&&!going?shown.version+'/'+shown.at.shot:''
      useEffect(()=>{report?.(spots,pin)},[spots,pin])
      useEffect(()=>{
        if(!shown||shown.seen||held.has(keyOf(shown)))return
        setHeld(s=>new Set(s).add(keyOf(shown)))
        post('inbox.seen',seenBody(id,shown)).then(()=>load(true),()=>{})
      },[shown&&keyOf(shown)])
      // What it would put up by itself, and whether it is its turn: 19-said.js askFirst settles it with the 设定 panel.
      const fresh=!box||box.quiet?[]:queue.filter(i=>!i.seen&&!offered.current.has(keyOf(i)))
      const wants=!box?'wait':atWork||!fresh.length?false:fresh[0].mustNod?'nod':true
      useEffect(()=>setAskNext(id,'bubble',wants),[id,wants])
      useEffect(()=>()=>setAskNext(id,'bubble',undefined),[id])
      const myTurn=askTurn(id)==='bubble'
      // It grows by itself only while he is stopped: not playing, circling, typing or in another popover.
      useEffect(()=>{
        // One question at a time: while the 设定 panel is up the bubble waits in the lamp (its number already counts it).
        // …and whether it may at all is one rule for the whole board (21-say.js): not over a sentence just said, not
        // while something he opened is up, not while the director is at work (it comes when he is done).
        if(!myTurn||askTurn(id)!=='bubble'||bubble||open||!still||typing||cover||otherTip||!sayNow({told:!!told||!!asking.told,panel,working:atWork}).pop)return
        if(!fresh.length)return
        queue.forEach(i=>offered.current.add(keyOf(i)))
        answered.current=false
        setBubble({id:keyOf(fresh[0]),at:queue.indexOf(fresh[0])})
      },[box,still,typing,cover,bubble,open,panel,told,asking.told,otherTip,atWork,myTurn])
      // (No first-time note at the lamp: the 现在 line says 导演有 N 件事等你回 · 看看 all the time, in the same words.)
      // Something he opened himself (设定, 故事, …) while the bubble is up: the bubble goes back into the lamp, still lit.
      useEffect(()=>{if(panel&&panel!=='inbox'&&bubble)close()},[panel])
      useEffect(()=>{if(cover&&bubble)close()},[cover])
      // He picked a shot: its row and wall sit where the bubble would cover them. Back into the lamp, still lit.
      useEffect(()=>{if(aside&&bubble)close()},[aside])
      // He pressed play to watch: the bubble goes back into the lamp, which stays lit. Not counted as ignoring it.
      useEffect(()=>{if(playing&&bubble)close()},[playing])
      useEffect(()=>{if((playing||cover||aside)&&told?.where==='bubble')setTold(null)},[playing,cover,aside])
      function close(){if(calm())setBubble(null);else setGoing(true)}
      function hide(){ // back into the lamp, which stays lit
        if(!answered.current)post('inbox.ignored',{film:id}).then(r=>setBox(b=>b&&{...b,quiet:!!r.quiet}),()=>{})
        close()
      }
      function turn(){const k=(at+1)%queue.length;setBubble({id:keyOf(queue[k]),at:k})}
      // `say` = what to say in place once the press has landed: {item, where, text, undo}. fn returning false says nothing.
      async function act(fn,say){
        if(working)return
        setWorking(true);answered.current=true
        try{
          if(say?.where==='row'&&!pinned.current.has(keyOf(say.item)))pinned.current.set(keyOf(say.item),pileOf(say.item))
          const r=await fn();setChanging(null)
          setTold(say&&say.text&&r!==false?{id:Date.now(),key:keyOf(say.item),where:say.where,text:say.text,undo:say.undo}:null)
          await refresh();await load(true);refreshList()
        }catch(e){setTold(null);fail(e);await refresh();await load(true)}finally{setWorking(false)}
      }
      const ask=item=>item
      const mine=item=>notes.findLast(n=>n.decision?.id===item.id&&n.decision?.version===item.version&&(n.decision.round||1)===(item.round||1))?.decision?.answer
      const decide=(item,option)=>post('decide',{film:id,version:item.version,id:item.id,round:item.round||1,optionId:option.optionId,expected:expectedAnswer(item,notes)})
      async function chip(r,label){
        try{
          if(!sid)throw chipStuck()
          insertChip(sid,r,label)
          if(typeof chipLanded==='function'&&!await chipLanded(sid,'clapperboard-note:'+r.id))throw chipStuck()
        }finally{setTimeout(()=>setTyping(typingNow()))}
      }
      // What a chip shows is resolved from the recorded edition in answerPreview.
      // 要 and a pick only put the answer into the composer: the sentence says so (SAY_QUEUED, the one sentence for
      // everything that has not reached the director yet).
      const tryIt=(item,where)=>act(async()=>{
        if(!sid)throw chipStuck()
        const {note}=await decide(item,item.options[1])
        if(!note)return false
        return putBack(item,note)
      },{item,where,text:SAY_QUEUED})
      const pick=(item,option,where)=>act(async()=>{
        if(!sid)throw chipStuck()
        const answer=option.label,{note}=await decide(item,option)
        if(!note)return false
        const preview=answerPreview(id,note,item)
        return chip(preview.r,words(answer))
      },{item,where,text:SAY_QUEUED})
      // 行 is recorded by Host on the press; 撤销 beside the sentence (and on the row afterwards) takes it back.
      const passBody=(item,on)=>item.noteId?['note.update',{film:id,note:item.noteId,pass:on,rev:item.rev||0,replyAt:item.replyAt}]:
        ['ack',{film:id,version:item.version,kind:item.kind,index:+item.id.split(':').pop(),state:on?'ok':null}]
      const pass=(item,where)=>act(()=>post(...passBody(item,true)),
        item.kind==='open'?null:{item,where,text:saidKind(item)==='no'?'好，知道了':'好，这条过了',undo:()=>unpass(item,where)})
      const unpass=(item,where)=>act(async()=>{
        await post(...passBody(item,false))
        if(where==='bubble'){offered.current.add(keyOf(item));setBubble({id:keyOf(item),at:0})}
      })
      // 撤回 takes the answer's chip out of the composer first, as the board's does; a chip it cannot take out keeps the answer.
      // Already sent, nothing is undone: it stays used and its chip goes back where it was (so does it when the host fails).
      // An answer that already went out to the director cannot be taken back: no 撤回 on it, and the composer is left alone
      // (what sits there under the same note is his follow-up, not this answer).
      const answerOf=item=>answerNote(item,notes)
      // The draft answer (unsent) and the chip it rides on: `chipped` says this tab's composer holds it (or may not judge
      // it); `sentBy` is the chip a send just took along, before Host has reconciled the note as sent: already his
      // answer, never a dropped chip.
      const draftAnswer=item=>{const n=answerOf(item);return n&&!noteWentOut(n)?n:null}
      const sentBy=item=>{const n=draftAnswer(item);return !!n&&chipSentOff('clapperboard-note:'+n.id)}
      const stuckNow=item=>stuck.has(keyOf(item))||sentBy(item)
      // `chipped`: this tab's composer holds the chip, or may not judge it at all — no draft answer (old rule), or the
      // chip was never in this tab (another tab may hold it: its 试试 is not ours to take back). Only a chip this tab has
      // held and no longer has is a dropped chip.
      // 「还没发」只在条真的在输入口里时才说（这一页的，或别的页的：thingState）。草稿还在、条哪儿都不在（升级前留下的、
      // 别处清掉的）：照没答过显示，再按一次「试试」就是同一份草稿带着条回来；这里不替他删任何东西。
      const chipped=item=>{const n=draftAnswer(item);return !n||thingState(sid,n,data.composing)!=='out'}
      const wentOut=item=>noteWentOut(answerOf(item))||sentBy(item)
      const takeBack=item=>act(async()=>{
        const n=answerOf(item)
        if(wentOut(item)){setStuck(s=>new Set(s).add(keyOf(item)));return}
        const source=n&&'clapperboard-note:'+n.id,had=!!source&&!!sid&&chipIn(sid,source)
        // 条在输入口里：和手删、垃圾桶同一条路（出「已删掉 · 恢复」）。不在（别的页拿着、升级前留下的）照旧在这里退。
        const whole=had&&typeof undoThing==='function'?undoThing(sid,id,{source}):null
        if(whole)return whole
        if(source&&sid&&!dropChip(sid,source))throw Error('composer')
        let r
        try{r=await clearAnswer(id,item.version,item.id,n?.id??null,n?.decisionAt||n?.created||item.answeredAt,n?.rev)}
        catch(e){if(had)putBack(item,n);throw e}
        if(r.sent){setStuck(s=>new Set(s).add(keyOf(item)));if(!r.cleared&&had)putBack(item,n)}
      })
      // The chip an answer put in the composer, built again the way 试试 and a pick built it.
      function putBack(item,n){
        const {r,label}=answerPreview(id,n,item)
        return chip(r,label)
      }
      // 条被手删：不在这里收尾了。30-chat.js 认出手删 → forgetThings → 后台一笔退掉草稿和题上的回答 → 上面的 useThings
      // 重读。以前这里自己猜「条不见了」再去撤（刷新后条没回来也算），现在没发的条刷新后会回来，不能再猜。
      // A chip a send took along: the message is on its way (sentBy already reads 用了); pull once so Host reconciles
      // the note as sent too.
      const sentKey=items.filter(sentBy).map(keyOf).join(',')
      useEffect(()=>{if(sentKey)refresh()},[sentKey])
      // 不用 on something already sent changes nothing: it stays used, without a 撤回 that cannot work.
      const skip=(item,where)=>act(async()=>{const r=await decide(item,item.options[0]);if(r?.sent){setStuck(s=>new Set(s).add(keyOf(item)));return false}},
        {item,where,text:'好，不改这里'})
      function redo(item){if(!sid)return fail(chipStuck());answered.current=true;setTold(null);close();setOpen(false);again(item)}
      // Which cut an item is about, in his words; '' for the newest.
      const cutWord=item=>{const i=versions.findIndex(v=>v.label===item.version),n=versions.length;return i===n-1||i<0?'':i===n-2?'上一版':'更早的一版'}
      // His words beside the tag: 导演没改成 + 「没改：…」 read twice, so the label at the front of the sentence is not shown.
      const sayOf=item=>item.trouble?modelsWord(item.say):words(item.kind==='reply'||item.kind==='changed'?saidBody(item.say):item.say)
      const kindTag=item=>h('span',{className:'cb-kind','data-kind':saidKind(item)},t(SAID_TAG[saidKind(item)]))
      const markOf=item=>markState(item,notes,stuckNow(item),chipped(item))
      // The three words about an answer of his — 还没发 / 已发 / 改好了 — all come from where its note is (30-chat.js thingState):
      // 'unsent' is 还没发 (chipped above), 'fixed' is 改好了 and names the cut it was fixed in, anything else that went out is 已发.
      const fixedOf=item=>{const n=(item.kind==='idea'||item.kind==='ask')&&answerNote(item,notes);return n&&thingState(sid,n,data.composing)==='fixed'?fixedIn(item,notes):null}
      const pileOf=item=>pinned.current.get(keyOf(item))||saidPile(item,markOf(item),unread(item),!!cutWord(item))
      function seeCut(version){setOpen(false);setTold(null);close();switchTo?.(version)}
      const named=(item,i)=>item.kind==='idea'?t(i?'导演想这样':'现在'):item.kind==='reply'&&item.images.length>1?(i?t('现在'):item.comment):''
      const spare=(item,shot,version)=>(shot=shot||item.at?.shot)?thumb(id,version||item.version,shot):null
      const ACT={'要':'yes','不要':'no','行':'ok','不行，我来圈':'redo','再说一句':'redo','知道了':'noted','可以改':'change','撤销':'undo','改成要':'yes','看改好的这一版':'see-cut','去看模型':'models','选一个':'pick','下一件':'next'}
      const go=(label,fn,cls='',mark)=>btn(mark?group(icon(mark),t(label)):t(label),fn,cls,{key:label,disabled:working,'data-act':ACT[label]})
      // The moves, by kind: 导演改好了 → 行 / 不行，我来圈; 导演没改成 → 知道了 / 再说一句 (nothing was done to say 行 to;
      // 再说一句 is the same circle follow-up as in the 意见 list); 导演想这样改 → 要 / 不要; 导演问你 → the options themselves;
      // a service that turned the director away → 去看模型 / 知道了.
      function movesOf(item,where){
        const k=item.kind,ok=()=>pass(item,where)
        if(item.trouble)return [go('去看模型',()=>{setOpen(false);firstRun.open('models')},'cb-primary'),go('知道了',ok)]
        if(k==='idea')return [go('要',()=>tryIt(item,where),'cb-primary'),go('不要',()=>skip(item,where))]
        if(saidKind(item)==='no')return [go('知道了',ok,'cb-primary'),go('再说一句',()=>redo(item))]
        if(k==='reply'||k==='changed')return [go('行',ok,'cb-primary'),go('不行，我来圈',()=>redo(item))]
        return k==='open'?[go('知道了',ok,'cb-primary')]:[]
      }
      // What an opened row of the list shows under its sentence: the pictures and the moves.
      function said(item){
        const q=item.kind==='ask'&&ask(item),options=q?.options||[],where='row'
        const now=q&&(mine(item)??(item.state==='assumed'?leaning(q):null))
        const open=item.state==='new'||changing===keyOf(item)
        const pics=q?div('cb-picks',options.map((o,i)=>{
          const label=o.label
          return btn(group(o.src&&h(Media,{src:pic(o.src),kind:o.kind,spare:spare(item,o.shot,o.version)}),
              span('cb-pickname',leans(q,label,i)&&span('cb-star',icon('star')),cut(words(label)))),
            ()=>pick(item,o,where),'cb-pick'+(label!=null&&label===now?' cb-picked':''),
            {key:o.optionId,disabled:working||!o.optionId||!open,'aria-pressed':label!=null&&label===now,'aria-label':words(label)||t('选用')})
        })):div('cb-pics',item.images.map((src,i)=>h('figure',{key:src||i},h(Media,{src:pic(src),kind:item.kinds?.[i],spare:item.kind==='idea'&&i>0?null:spare(item)}),
          named(item,i)&&h('figcaption',{title:named(item,i)},named(item,i)))))
        const k=item.kind,s=item.state,fixed=fixedOf(item)
        // 导演先替你选了 → 可以改. Afterwards: 撤销 takes back an answer not sent yet, or a 行.
        const moves=s==='new'?movesOf(item,where):
          s==='assumed'&&q?[changing!==keyOf(item)&&go('可以改',()=>setChanging(keyOf(item)),'','swap')]:
          s==='used'&&(k==='idea'||k==='ask')&&!stuckNow(item)&&!wentOut(item)?[go('撤销',()=>takeBack(item),'','undo')]:
          s==='used'&&(k==='reply'||k==='changed')?[go('撤销',()=>unpass(item,where),'','undo')]:
          s==='unused'&&k==='idea'?[go('改成要',()=>tryIt(item,where),'cb-primary')]:[]
        if(fixed&&versions.some(v=>v.label===fixed))moves.push(go('看改好的这一版',()=>seeCut(fixed),'cb-primary'))
        const ask1=(s==='new'||changing===keyOf(item))&&q&&h('span',{className:'cb-pickone'},t('选一个'))
        const old=cutWord(item)&&h('p',{className:'cb-oldcut'},t(cutWord(item)==='上一版'?'画面已换到上一版':'画面已换到更早的一版'),
          btn(t('回最新这一版'),()=>switchTo?.(latest),'cb-told-undo'))
        const line=told&&told.where==='row'&&told.key===keyOf(item)&&h(Told,{key:told.id,text:told.text,stay:true})
        // The same change said another way in the delivery (Host: item.also) is part of this one, not a second thing to answer.
        const also=(item.also||[]).map((s,i)=>h('span',{key:i,className:'cb-also'},words(saidBody(s))))
        return group(old,pics,also.length>0&&h('p',{className:'cb-alsos'},also),
          div('cb-moves',ask1,...moves.filter(Boolean),span('cb-grow')),line)
      }
      // The bubble: one bar, one sentence, two moves in two places of a fixed width, so nothing moves from one thing to the
      // next. The sentence (with what the delivery said differently about the same change) opens the list at its row, where
      // the pictures and every word are. After a press the bar says what it did, 撤销 and 下一件 where the moves were: a
      // second press on the same spot can only go on, never answer the next thing unread.
      function reveal(item){
        lamp();setUnfold(keyOf(item))
        if(label&&item.version!==label&&versions.some(v=>v.label===item.version))switchTo?.(item.version)
      }
      function bar(){
        const done=told?.where==='bubble'?told:null,next=()=>setTold(null)
        const more=!done&&(shown.also||[]).filter(s=>!sameWords(s,shown.say)).map(s=>words(saidBody(s)))
        const face1=!done&&!!shown.images.length&&place?.at==='top'&&picture(face(shown),spare(shown))
        const acts=done?[done.undo&&go('撤销',done.undo),queue.length>0&&go('下一件',next,'cb-primary')]:
          shown.kind==='ask'?[go('选一个',()=>reveal(shown),'cb-primary')]:movesOf(shown,'bubble')
        return h('div',{key:'bubble',className:'cb-ask'+(going?' out':''),'data-at':place?.at,'data-kind':done?'told':shown.kind,role:'group','aria-label':t('导演对你说的话'),
          style:place?{left:place.left,right:place.right,top:place.top,height:place.height}:{visibility:'hidden'},onAnimationEnd:e=>{
            if(going&&e.target===e.currentTarget){setGoing(false);setBubble(null)}
          }},
          done?h(Told,{key:done.id,text:done.text,ms:done.undo?7000:4000,gone:()=>setTold(x=>x&&x.id===done.id?null:x)}):
            btn(group(face1,h('span',{className:'cb-ask-words'},kindTag(shown),[sayOf(shown),...more].join(' '))),()=>reveal(shown),'cb-ask-say',{'aria-label':sayOf(shown)}),
          !done&&queue.length>1&&btn(group(`${at+1}/${queue.length}`,icon('next')),turn,'cb-ask-next',{...tip('下一条','left')}),
          div('cb-moves',...acts),
          tool('close','收起',done?()=>{setTold(null);close()}:hide,{...tip('先收起，回头在「导演」里看','left'),'data-act':'put-away'}))
      }
      // The inbox: everything he was told, by cut, newest first. A row opens in place into the bubble's content.
      useEffect(()=>{
        if(!open)return
        const away=e=>{if(!me.current?.contains(e.target))setOpen(false)}
        const esc=e=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false)}}
        document.addEventListener('pointerdown',away,true);document.addEventListener('keydown',esc,true)
        return ()=>{document.removeEventListener('pointerdown',away,true);document.removeEventListener('keydown',esc,true)}
      },[open])
      useEffect(()=>{if(cover)setOpen(false)},[cover])
      useEffect(()=>{
        if(!unfold)return
        const el=[...me.current?.querySelectorAll('.cb-mail.open')||[]][0]
        el?.scrollIntoView({block:'nearest',behavior:calm()?'auto':'smooth'})
      },[unfold])
      useEffect(()=>{if(open&&bubble)close()},[open])
      function lamp(){setUnfold(null);setChanging(null);setTold(null);pinned.current.clear();setPastOpen(false);setOpen(!open);if(!open)answered.current=true}
      function fold(item){
        const k=keyOf(item)
        setChanging(null);setUnfold(unfold===k?null:k)
        if(told?.where==='row'&&told.key!==k)setTold(null)
        // A row about another cut than the one on screen: the picture goes to that cut, and the row says so.
        if(unfold!==k&&label&&item.version!==label&&versions.some(v=>v.label===item.version))switchTo?.(item.version)
        if(item.seen||unfold===k)return
        setHeld(s=>new Set(s).add(k))
        post('inbox.seen',seenBody(id,item)).then(()=>load(true),()=>{})
      }
      const latest=versions.at(-1)?.label
      function face(item){
        const q=item.kind==='ask'&&ask(item),now=q&&(mine(item)??(item.state==='assumed'?leaning(q):null))
        const k=q?Math.max(0,(q.options||[]).findIndex(o=>(o.label??o)===now)):item.kind==='idea'||item.kind==='reply'?item.images.length-1:0
        const o=q&&q.options?.[k]
        if(q)return o?.kind==='video'?spare(item,o.shot,o.version):pic(o?.src)
        // The row's small picture is always a still: a clip shows the shot it is about.
        if(item.kinds?.[k]==='video')return spare(item,o?.shot,o?.version)||pic(item.images.find((_,i)=>item.kinds[i]!=='video'))
        return pic(item.images[k]||item.images[0])
      }
      // The status word (19-said.js markWord): 还没发 / 已发 / 改好了 / 没要 / 过了; a yellow dot = waits on his answer.
      const mark=item=>{const s=markOf(item),w=markWord(item,s,fixedOf(item))
        // 宿主收下了、还排在导演手头这件事后面的回答：不说「已发」（30-chat.js chipWent）。
        const an=w==='已发'&&draftAnswer(item),say=an&&chipWent('clapperboard-note:'+an.id)==='queued'?'排着':w
        return group(say&&s!=='assumed'&&span('cb-mark'+(s==='pending'?' cb-mark-wait':say==='改好了'?' cb-mark-done':''),t(say)),
          awaitsReply(item)&&h('i',{className:'cb-new','aria-label':t('等你回')}))}
      // A row opened in the list is brought whole into view: its buttons are never left under the fold of a short window.
      useEffect(()=>{
        if(!open||!unfold)return
        const el=me.current?.querySelector('.cb-inbox .cb-mail.open'),see=()=>el?.scrollIntoView({block:'nearest'})
        see()
        // Its pictures arrive a moment later and push the buttons down.
        const imgs=[...(el?.querySelectorAll('img')||[])].filter(i=>!i.complete)
        imgs.forEach(i=>i.addEventListener('load',see,{once:true}))
        return ()=>imgs.forEach(i=>i.removeEventListener('load',see))
      },[open,unfold])
      function row(item){
        const on=unfold===keyOf(item),far=cutWord(item)
        return h('div',{key:keyOf(item),className:'cb-mail'+(on?' open':''),'data-kind':item.kind},
          btn(group(!on&&!!item.images.length&&picture(face(item),spare(item)),
              span('cb-rowmain',span('cb-rowtop',kindTag(item),far&&!on&&span('cb-oldtag',t(far))),span('cb-rowwords',sayOf(item))),mark(item)),
            ()=>fold(item),'cb-row',{'aria-expanded':on}),on&&said(item))
      }
      const quiet=!!box?.quiet
      // The list: what waits on his answer first, then what he answered but has not sent, then what he was only told;
      // everything else is the past, folded, by cut (which cut and when).
      const piles={wait:[],unsent:[],tell:[],past:[]}
      if(open)for(const i of items)piles[pileOf(i)].push(i)
      const pile=(name,title,n)=>piles[name].length>0&&h(Fragment,{key:name},h('h4',null,t(title)+(n?' · '+n:'')),piles[name].map(row))
      const pastCuts=[...new Set(piles.past.map(i=>i.version))]
      const past=piles.past.length>0&&h(Fragment,{key:'past'},
        btn(group(span('cb-grow',t('以前的')+' · '+piles.past.length),icon(pastOpen?'down':'next')),()=>setPastOpen(!pastOpen),'cb-past',{'aria-expanded':pastOpen}),
        pastOpen&&pastCuts.map(c=>h(Fragment,{key:c},h('h5',null,versionTitle(c,versions,stamp,t)),piles.past.filter(i=>i.version===c).map(row))))
      const inbox=open&&div('cb-pop cb-inbox',
        div('cb-inbox-head',h('b',null,t('导演对你说的话'))),
        div('cb-scroll',!items.length&&h('p',{className:'cb-inbox-empty'},t('导演还没说话。他有话时，这盏灯会亮。')),
          pile('wait','等你回的',queue.length),pile('unsent','还没发给导演的'),pile('tell','告诉你一声的'),past),
        btn(group(span('cb-grow',t('导演有话时自动弹出来')),span('cb-switch')),()=>act(()=>post('film.update',{film:id,lampQuiet:!quiet})),'cb-quiet',
          {role:'switch','aria-checked':!quiet,disabled:working}))
      const lampName=lit?t('导演：{n} 件事等你回').replace('{n}',queue.length):t('导演对你说的话')
      return h('div',{ref:me,className:'cb-lampbox'},btn(group(h(LampIcon,{lit}),span('cb-lamp-word',t('导演')),lit&&span('cb-lampcount'+(nod?' nod':''),queue.length),
            news&&h('i',{className:'cb-lamp-news'})),
          lamp,'cb-lamp'+(open?' cb-on':''),{'aria-label':lampName,'aria-expanded':open,'data-tip':lampName,'data-tip-at':'left'}),
        popUp&&bar(),inbox)
    }
    STYLES.push(`
 /* The lamp carries its word; the number sits on the bulb. A quiet dot = something he was only told. */
 .cb-view .cb-lamp{width:auto;min-width:50px;padding:0 14px 0 9px;gap:2px;border-radius:999px;font-size:14px;font-weight:600}
 .cb-lamp-word{white-space:nowrap;margin-left:8px}
 .cb-lamp:not(:has(.cb-lampcount)) .cb-lamp-word{margin-left:0;color:var(--sub)}
 .cb-lamp-news{position:absolute;left:33px;top:10px;width:8px;height:8px;border-radius:50%;background:var(--sub);box-shadow:0 0 0 2px var(--stage)}
 /* The bubble: one bar (19-said.js bubblePlace says where), its height and the two moves' places the same for everything. */
 .cb-ask{position:absolute;z-index:5;display:flex;align-items:center;gap:4px;padding:0 0 0 4px;border-radius:999px;background:var(--raise);color:var(--ink);
   box-shadow:0 0 0 1px var(--hair);container:cb-ask / inline-size;animation:cb-ask-in 200ms var(--curve)}
 .cb-ask.out{animation:cb-ask-out 140ms ease-out forwards;pointer-events:none}
 @keyframes cb-ask-in{from{opacity:0}}
 @keyframes cb-ask-out{to{opacity:0}}
 .cb-view .cb-ask>.cb-ask-say{flex:1 1 0;min-width:0;height:100%;min-height:0;justify-content:flex-start;gap:8px;padding:0 4px 0 8px;border-radius:999px;font-weight:500;text-align:left}
 .cb-ask-say img{flex:none;width:64px;height:36px;object-fit:cover;border-radius:8px;background:var(--well)}
 .cb-ask-words{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-size:13px;line-height:20px;overflow-wrap:anywhere}
 .cb-ask-words .cb-kind{height:20px;margin-right:8px;line-height:20px}
 .cb-ask>.cb-told{flex:1 1 0;padding-left:12px}
 .cb-view .cb-ask>.cb-ask-next{flex:none;gap:0;padding:0 4px;font-size:13px;color:var(--sub);font-variant-numeric:tabular-nums}
 .cb-ask-next svg{width:14px;height:14px}
 .cb-view .cb-ask>.cb-moves{flex:none;display:grid;grid-template-columns:104px 80px;gap:4px;min-height:0}
 .cb-view .cb-ask>.cb-moves>button{grid-area:1/1;min-width:0!important;padding:0!important;line-height:16px;white-space:normal;word-break:keep-all;text-wrap:balance}
 .cb-view .cb-ask>.cb-moves>.cb-primary{grid-area:1/2}
 .cb-view .cb-ask>.cb-tool{border-radius:50%;color:var(--dim)}
 /* In the 现在 row it stands in for that line, which comes back when the bar goes; 导演回话了 always waits for it (one voice at a time). Words that did not go out come first. */
 .cb-view:has(.cb-ask[data-at=row]) .cb-turn-pill:not([data-kind=failed]),.cb-view:has(.cb-ask) .cb-turn-pill[data-kind=refused]{visibility:hidden}
 .cb-view:has(.cb-turn-pill[data-kind=failed]) .cb-ask[data-at=row]{display:none}
 @container cb-ask (width < 480px){.cb-ask-words .cb-kind:not([data-kind=no]){display:none}}
 @container cb-ask (width < 420px){.cb-view .cb-ask>.cb-ask-next{display:none}.cb-view .cb-ask>.cb-moves{grid-template-columns:72px 64px}.cb-view .cb-ask>.cb-moves>button{font-size:13px!important;line-height:14px!important}}
 .cb-pickone{font-size:13px;color:var(--sub);padding:0 8px}
 /* The list */
 /* The list reaches down over the strip: it lies above the playhead (both were z-index 5, and the white line showed through). */
 .cb-view .cb-inbox{width:min(calc(100% - 20px),440px);z-index:6}
 /* The lamp's tip never lies over its own bubble. */
 .cb-view .cb-lampbox:has(>.cb-ask) .cb-lamp::after{display:none}
 .cb-view .cb-mail.open .cb-pics{grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
 .cb-inbox-head{display:flex;flex-direction:column;gap:2px;padding:6px 10px 8px}
 .cb-inbox-head b{font-size:16px;line-height:22px;font-weight:600}
 .cb-inbox-head span{font-size:13px;line-height:18px;color:var(--sub)}
 .cb-inbox-empty{margin:18px 10px 22px;font-size:14px;color:var(--sub)}
 .cb-view .cb-inbox h4{margin:10px 8px 4px;font-size:13px;font-weight:600;color:var(--ink)}
 .cb-inbox h5{margin:8px 8px 2px;font-size:13px;font-weight:500;color:var(--dim)}
 .cb-view .cb-inbox .cb-past{width:100%;justify-content:flex-start;height:40px;margin-top:6px;padding:0 8px;border-radius:8px;font-size:13px;font-weight:600;color:var(--sub)}
 .cb-inbox .cb-past svg{width:15px;height:15px}
 .cb-rowmain{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:4px}
 .cb-rowtop{display:flex;align-items:center;gap:6px;max-width:100%}
 .cb-oldtag{font-size:13px;color:var(--dim);white-space:nowrap}
 .cb-rowmain .cb-rowwords{flex:none;max-width:100%}
 .cb-mark.cb-mark-done{color:var(--ink)}
 .cb-mail.open .cb-rowmain .cb-rowwords{padding-left:0}
 .cb-oldcut{margin:0 10px 6px;font-size:13px;line-height:18px;color:var(--sub)}
 .cb-mail>.cb-told{margin:0 10px 4px}
`)
    // ------------------------------------------------------------------ one thing said at a time
    // Five things on the board can speak: the sentence said in place after a press, a thing he opened himself (the lamp's
    // list, 还没发 list, 设定, 故事, the versions, 意见, a wall of samples), the director's bubble, the 现在 line, and a
    // first-time note. Each used to decide alone, so two said the same thing on one screen, or one lay over another.
    // Now each asks sayNow. The higher one stays; the lower ones keep quiet meanwhile (they do not queue, they wait):
    //   1  the sentence after a press    the bubble does not pop, no note
    //   2  a thing he opened             the bubble does not pop (one already up goes back into the lamp), no note,
    //                                    and the 现在 line does not repeat what that thing is saying right there
    //   3  the bubble                    the 现在 line does not say 导演有 N 件事等你回 (the bubble is one of them), no note
    //   4  the 现在 line                 a note that would say the same sentence is never shown at all
    //   5  a first-time note
    // And the bubble does not pop while the director is at work: the lamp stays lit, it comes when he is done.
    // Who is up is kept with setAsking / useAsking (19-said.js): told, inbox, unsent, cards, story, versions, notes, wall, bubble.
    // <pure:say>
    const SAY_PANELS=['inbox','unsent','cards','story','versions','notes','wall','drawing']
    // What the 现在 line says all the time in the same words: the note of that name is not said as well.
    const SAY_TWICE={'lamp-first':'waiting','first-pending':'unsent'}
    function sayPanel(up){
      for(const k of SAY_PANELS)if(up&&up[k])return k
      return null
    }
    // s: told (a sentence after a press is up) · panel (sayPanel) · bubble (it is up) · working (the director is at it)
    //    turn (the kind the 现在 line wants to say, 18-turn.js turnPick) · tip (the note that wants to show)
    // → pop   may the bubble come up by itself
    //   turn  the kind the 现在 line says (null: nothing);  acts  may it carry its buttons
    //   tip   may that note show
    function sayNow(s){
      const told=!!s.told,panel=s.panel||null,bubble=!!s.bubble
      let turn=s.turn||null,acts=true
      if(turn==='waiting'&&(bubble||panel==='inbox'))turn=null
      if(turn==='unsent'&&panel==='unsent')acts=false
      return {pop:!told&&!panel&&!s.working,turn,acts,tip:!!s.tip&&!told&&!panel&&!bubble&&!SAY_TWICE[s.tip]}
    }
    // </pure:say>
    // 设定 that wait on him, per film (25-cards.js says how many and how to open them): the 现在 line reads it.
    const castNow=new Map(),castWatch=new Set(),castDoors=new Map()
    function setCastDue(id,n){if((castNow.get(id)||0)===n)return;castNow.set(id,n);castWatch.forEach(fn=>fn())}
    const castDue=id=>castNow.get(id)||0
    function useCastDue(){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>{castWatch.add(bump);return ()=>{castWatch.delete(bump)}},[])
    }
    const openCast=id=>castDoors.get(id)?.()
    // A component says it is up for as long as `on` (and takes it back when it goes).
    // A sentence that explains a press is said until he has made that press once (then the thing itself has shown him).
    const ONCE_KEY='cb-once-seen'
    const onceRead=()=>{try{return JSON.parse(localStorage.getItem(ONCE_KEY)||'[]')}catch{return []}}
    const onceSeen=key=>onceRead().includes(key)
    function onceMark(key){const seen=onceRead();if(!seen.includes(key))try{localStorage.setItem(ONCE_KEY,JSON.stringify([...seen,key]))}catch{}}
    function onceReset(){try{localStorage.removeItem(ONCE_KEY)}catch{}}
    // Counted: several sentences can be up at once (told), the name is up until the last has gone.
    const sayUps=new Map()
    function sayUp(name,by){const n=Math.max(0,(sayUps.get(name)||0)+by);sayUps.set(name,n);setAsking(name,n>0)}
    function useSayUp(name,on){
      useEffect(()=>{if(!on)return;sayUp(name,1);return ()=>sayUp(name,-1)},[name,!!on])
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 /* the bubble or the lamp's list is up: the 现在 line does not say 等你回 as well (its room stays, nothing jumps) */
 .cb-view.cb-say-nowait .cb-turn-pill[data-kind=waiting]{display:none}
}
`)
    // ------------------------------------------------------------------ cards: 设定 (the film's people, things, places, look)
    // The director lays out two to four pictures of someone or something ("主角我想了这几个样子"). They open under the
    // picture. Looking and settling are two things (UX-PLAN-1220): a press on a picture only shows it large (‹ › go through
    // them); 「就用这张」 under it settles it, and the pick rides in the composer as a chip with its picture — the panel says
    // so in place (记下了，还没发给导演). Everything settled sits by the title as 设定: open it to look again or change one.
    const cardKind={person:'人物',thing:'东西',place:'地方',look:'感觉'}
    const cardSrc=(film,card,n)=>url('card.media',{film,id:card.id,n,round:card.round||1})
    // Waiting for a pick: never picked, or the director brought a new round of it (the old pick holds until then).
    const cardDue=c=>!c.locked||c.locked.round<(c.round||1)
    // A card (and round) opens by itself once per page; after that it waits in the stack with a yellow dot.
    const cardOffered=new Set()
    function cardPicked(c){return c.locked&&!cardDue(c)?c.locked.n:null}
    // 定稿卡的回包怎么落到这一页上。`mine` 是这一页刚做、还等 Host 同意的选择（撤回后是 {locked:null}）：Host 的说法
    // 和它一样了（同一张、同一轮）就把它删掉——回包和上次逐字段相同也要做这一次和解，否则旧猜测会一直遮住 Host 的
    // 新选择（别页选了另一张，这一页还画「没认定」、黄点还在）。返回原对象=没有变化，不用 setState。
    function cardMineSettled(mine,all){
      let out=mine
      for(const c of all){
        const m=out[c.id]
        if(m&&(m.locked?.n??null)===(c.locked?.n??null)&&(m.locked?.round??null)===(c.locked?.round??null)){
          if(out===mine)out={...mine}
          delete out[c.id]
        }
      }
      return out
    }
    // 一个 cards 回包落到这一页的下一份状态：`force`（刚做过操作之后的 load）不管相同与否都收下；否则逐字段相同就
    // 保住旧 cards。mine 的和解不跟着「相同就返回」走。返回同一份对象=什么都不用 setState。
    function cardsAnswer(prev,all,force){
      const same=!force&&pollSame(prev.cards,all)
      const mine=cardMineSettled(prev.mine,all)
      return {cards:same?prev.cards:all,mine,changed:!same||mine!==prev.mine}
    }
    // A pick on a card as its chip, under the card's key (cast:<film>:<card>): the one builder for a pick just made here and
    // for one added back from 意见 (70-viewer.js), so a new pick later takes its place either way.
    const choiceConflicts=new Map(),choiceChecks=new Map()
    async function syncBoardChoice(sid,c,notes){
      const {source,r}=c,{film,key}=r,cast=key.startsWith('cast:')
      if(choiceChecks.has(source))return
      choiceChecks.set(source,true)
      try{
        const rows=await request(cast?'cards':'samples',{film})
        if(chipAt(sid,key)?.source!==source||!Array.isArray(rows))return
        const row=rows.find(x=>key===(cast?'cast:':'wall:')+film+':'+x.id)
        const id=cast?row?.locked?.noteId:row?.noteId,n=notes.find(n=>n.id===id)
        if(id&&!n)return // a newer pick between the film and board responses
        if(!id||n.state!=='draft'){
          if(notes.some(x=>x.id===r.id)&&!row)return
          choiceConflicts.delete(source);dropChip(sid,source);return
        }
        if(id===r.id){if(!choiceConflicts.delete(source))return}
        else{
          if(choiceConflicts.get(source)?.r?.id===id)return
          choiceConflicts.set(source,cast?castChip(film,row,row.locked.n,n):wallChip(film,row,row.picked,n,r.caption))
        }
        emitThings({type:'revision',sid,film})
      }catch{}finally{choiceChecks.delete(source)}
    }
    function castKey(film,card){return 'cast:'+film+':'+card}
    function castChip(film,card,n,note){
      const round=card.locked?.noteId===note.id?card.locked.round:card.round||1
      return {key:castKey(film,card.id),r:{kind:'note',film,id:note.id,rev:note.rev||0,words:words(note.comment),see:[rel('card.media',{film,id:card.id,n,round,note:note.id})]},label:card.name}
    }
    // The stack by the title and the panel under the picture. `still` is the lamp's own rule: not playing, circling or
    // deciding, so nothing opens under his hand.
    function CastEntry({id,poll,sid,still,aside}){
      const [cards,setCards]=useState(null),[open,setOpen]=useState(null) // null | 'cast' | a card id
      const [mine,setMine]=useState({}) // card id -> {locked} picked or taken back here, until the host says the same
      const [offer,setOffer]=useState(null),[busy,setBusy]=useState(false),[error,fail]=useState()
      const me=useRef(),panel=useRef(),ticket=useRef(0),cardsNow=useRef(null),mineNow=useRef({})
      // The picture he is looking at large (an option's index), and the sentence said where he pressed 就用这张.
      const [look,setLook]=useState(null),[toldAt,setToldAt]=useState(null),lookBox=useRef()
      useEffect(()=>{setLook(null);setToldAt(null)},[open])
      useEffect(()=>{if(look!=null){onceMark('card-look');lookBox.current?.focus({preventScroll:true})}},[look!=null])
      // One question on the board at a time (19-said.js): while this panel is up the lamp's bubble waits in the lamp.
      const asking=useAsking(),otherTip=useOtherTip(['cast-first'])
      useEffect(()=>{setAsking('cards',!!open);return ()=>setAsking('cards',false)},[!!open])
      // The lamp's bubble covers where a card opens: subscribe to it (20-lamp.js) so a card that waited can pop the moment
      // the bubble is gone, without waiting for a poll to redraw this part.
      const [bubbleRev,bumpBubble]=React.useReducer(n=>n+1,0)
      useEffect(()=>watchBubble(bumpBubble),[])
      // A card's chip is found in the composer by the card (cast:<film>:<card>), so after another film and back it is still
      // the one a new pick replaces. The draft of a pick he changed from waits here while 撤回 can still bring it back.
      const ckey=card=>castKey(id,card),later=useRef([])
      function settle(){
        const gone=later.current
        later.current=[]
        for(const note of gone)post('note.update',{film:id,note:note.id,rev:note.rev,delete:true}).catch(()=>{})
      }
      useEffect(()=>()=>settle(),[])
      mineNow.current=mine
      // force: 刚做过操作（选、撤回）之后的 load——回包相同也收下，并且照样做 mine 的和解。轮询/挂载时不 force：
      // 回包逐字段相同就和解完不 setState。
      async function load(force){
        const token=++ticket.current
        try{
          const list=await request('cards',{film:id})
          if(token!==ticket.current)return
          const all=Array.isArray(list)?list:[]
          const next=cardsAnswer({cards:cardsNow.current,mine:mineNow.current},all,!!force)
          if(!next.changed)return
          cardsNow.current=next.cards;mineNow.current=next.mine
          setCards(next.cards);setMine(next.mine)
        }catch{if(!cardsNow.current&&token===ticket.current)setAskNext(id,'cards',false)} // no answer: the bubble need not wait for it
      }
      useEffect(()=>{load()},[id,poll])
      // 这一页删了 / 恢复了一件事（30-chat.js forgetThings）：选的是哪张马上跟着变（先照没选显示），再以后台为准。
      const goneLocks=useRef({})
      useThings(e=>{
        if(e.film!==id||e.type==='busy')return
        const ids=(e.items||[]).filter(i=>i.type==='note').map(i=>i.id)
        if(e.type==='gone')for(const c of cardsNow.current||[])if(c.locked?.noteId&&ids.includes(c.locked.noteId)){
          goneLocks.current[c.locked.noteId]=c.id
          setMine(m=>({...m,[c.id]:{locked:null}}))
        }
        if(e.type==='back'||e.type==='purged'){
          const back=ids.map(n=>goneLocks.current[n]).filter(Boolean)
          ids.forEach(n=>{delete goneLocks.current[n]})
          if(back.length)setMine(m=>{const x={...m};back.forEach(c=>{delete x[c]});mineNow.current=x;return x})
        }
        load(true)
      })
      useFilmPoll(load)
      // One thing under the picture at a time: a shot he has just picked (its row, its wall) takes the place; the stack keeps its dot.
      useEffect(()=>{if(aside)setOpen(null)},[aside])
      const list=(cards||[]).map(c=>mine[c.id]?{...c,locked:mine[c.id].locked}:c)
      // StoryVoid supplies poll before a first cut exists. There is no 意见 list there.
      const [draft,setDraft]=useState(null),view=list.find(c=>c.id===open),lock=view?.locked
      useEffect(()=>{
        if(poll==null||!sid||!lock?.noteId||look!==lock.n||cardDue(view)){setDraft(null);return}
        let live=true
        request('film',{id}).then(data=>{
          if(!live)return
          const note=data.notes?.find(n=>n.id===lock.noteId&&(n.rev||0)===(lock.rev||0))
          setDraft(note&&!data.versions?.length&&thingState(sid,note,data.composing)==='out'?note:null)
        },()=>{if(live)setDraft(null)})
        return ()=>{live=false}
      },[id,sid,poll,open,look,lock?.noteId,lock?.rev,lock?.n,view?.round])
      const waiting=list.filter(cardDue)
      // The 现在 line says 导演出了样子给你挑 · N 项 and opens this panel (21-say.js).
      useEffect(()=>{setCastDue(id,waiting.length)},[id,waiting.length])
      useEffect(()=>{const f=()=>setOpen(o=>o||waiting[0]?.id||'cast');castDoors.set(id,f);return ()=>{if(castDoors.get(id)===f)castDoors.delete(id);setCastDue(id,0)}},[id,waiting[0]?.id])
      // One thing he opened at a time: 故事, the lamp's list, the versions or 意见 coming up folds this panel.
      useEffect(()=>{if(open&&(asking.story||asking.inbox||asking.versions||asking.notes))setOpen(null)},[asking.story,asking.inbox,asking.versions,asking.notes])
      // Esc puts it away wherever he is on the board (the press that opened it left him on the button, outside the panel):
      // the large picture first. Not from a field, nor from a screen that lies over the board.
      useEffect(()=>{
        if(!open)return
        const esc=e=>{
          if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||e.target.closest?.('input,textarea,[contenteditable]'))return
          const a=document.activeElement
          if(a&&a!==document.body&&!me.current?.closest('.cb-view')?.contains(e.target))return
          e.stopPropagation()
          if(look!=null)setLook(null);else setOpen(null)
        }
        document.addEventListener('keydown',esc)
        return ()=>document.removeEventListener('keydown',esc)
      },[open,look])
      // Whether it opens before or after the lamp's bubble is one rule (19-said.js askFirst).
      const c=waiting.find(c=>!cardOffered.has(id+'/'+c.id+'/'+c.round)),wants=!cards?'wait':!!c
      useEffect(()=>setAskNext(id,'cards',wants),[id,wants])
      useEffect(()=>()=>setAskNext(id,'cards',undefined),[id])
      const myTurn=askTurn(id)==='cards'
      useEffect(()=>{
        if(open||!still||!c||!myTurn)return
        // Never while the lamp's bubble is asking something: it opens when that has gone (the entry shows 「N 项待选」 meanwhile).
        if(otherTip||askingNow.bubble||sayPanel(askingNow))return
        waiting.forEach(w=>cardOffered.add(id+'/'+w.id+'/'+w.round))
        setAsking('cards',true);setOpen(c.id)
      },[cards,still,open,bubbleRev,asking.bubble,otherTip,myTurn])
      // The first time the director asks him to settle something and the panel is not open: one sentence at the entry.
      const castTip=waiting.length>0&&!open&&!asking.bubble
      useEffect(()=>castTip?firstTime('cast-first',()=>me.current||null,t('导演请你给片子定几样设定。点开挑一挑。'),{pri:1}):undefined,[castTip])
      // With a film the panel lies over the filmstrip and is as high as it: the picture keeps its size and its place, and
      // nothing covers it. Before the first cut (故事) there is no picture: it sits on the desk and the story makes room.
      useLayoutEffect(()=>{
        const view=me.current?.closest('.cb-view'),el=panel.current
        if(!view||!el)return
        const desk=view.querySelector(':scope>.cb-desk')
        const screen=view.querySelector(':scope>.cb-screen')
        const fit=()=>{
          view.style.setProperty('--cb-cards-h',el.offsetHeight+'px')
          const over=!!desk&&!!screen?.querySelector(':scope>.cb-stage')
          el.style.bottom=(desk&&!over?desk.offsetHeight:0)+'px';el.style.height=over?desk.offsetHeight+'px':''
          // The large picture lies over the stage, between the head and this panel.
          view.style.setProperty('--cb-look-top',(screen?screen.offsetTop:0)+'px')
          // …and only the picture: the tools row and the 现在 line under it stay in sight (你有 N 条还没发 must not be covered).
          const stage=screen?.querySelector(':scope>.cb-stage')
          view.style.setProperty('--cb-look-bot',(stage?Math.max(0,Math.round(view.getBoundingClientRect().bottom-stage.getBoundingClientRect().bottom)):(desk?desk.offsetHeight:0)+el.offsetHeight)+'px')
        }
        fit()
        // (next frame: fitting moves the stage, which must not come back into this same round of the observer)
        let due=0
        const watch=new ResizeObserver(()=>{cancelAnimationFrame(due);due=requestAnimationFrame(fit)})
        watch.observe(el);if(desk)watch.observe(desk);if(screen)watch.observe(screen)
        return ()=>{cancelAnimationFrame(due);watch.disconnect();view.style.removeProperty('--cb-cards-h')}
      },[!!open&&!!cards?.length])
      // 原位那句话从这件事现在真到哪了现算（19-said.js useThingLive）：发出去了就退回「现在用的就是这张」。
      const cardAt=useThingLive(sid,{key:open&&open!=='cast'?castKey(id,open):''})
      if(!list.length)return null
      const card=open&&open!=='cast'?list.find(c=>c.id===open):null
      async function choose(c,n){
        if(busy)return
        if(!sid)return fail(chipStuck())
        const prev=c.locked,expected=prev?.noteId?{id:prev.noteId,rev:prev.rev||0}:null
        if(cardPicked(c)===n)return
        setMine(m=>({...m,[c.id]:{locked:{n,round:c.round||1}}}))
        setBusy(true);fail()
        // A change before this one can no longer be taken back.
        settle()
        let old=null,note=null
        try{
          // Changing his mind before sending: the earlier pick's chip leaves (or nothing changes), so the director reads one
          // answer; its draft stays until 撤回 is over (settle), so 撤回 can put that pick back whole.
          await swapChip(sid,ckey(c.id),async was=>{
            old=was?.r?.id===expected?.id&&(was?.r?.rev||0)===expected?.rev?was:null
            note=(await post('card.pick',{film:id,id:c.id,n,round:c.round||1,expected})).note
            return note&&castChip(id,c,n,note)
          },e=>{throw e})
          if(typeof chipLanded==='function'&&!await chipLanded(sid,'clapperboard-note:'+note.id))throw chipStuck()
          if(expected&&expected.id!==note?.id)later.current.push(expected)
          setMine(m=>({...m,[c.id]:{locked:{n,round:c.round||1,noteId:note.id,rev:note.rev||0}}}))
          setToldAt({id:Date.now(),card:c.id,n})
          setOffer({key:Date.now(),card:c.id,note:note.id,rev:note.rev||0,old,oldId:expected?.id})
          load(true);refreshList()
        }catch(e){
          // Host saved a lock but the composer rejected its chip. Only undo our own revision.
          if(note)try{
            const r=await post('card.pick',{film:id,id:c.id,n:null,expected:{id:note.id,rev:note.rev||0}})
            if(old&&r.card?.locked?.noteId===old.r.id&&(r.card.locked.rev||0)===(old.r.rev||0))backChip(sid,old)
          }catch(rollback){e=rollback}
          setMine(m=>{const x={...m};delete x[c.id];return x})
          load(true);refreshList()
          fail(e)
        }finally{setBusy(false)}
      }
      // 撤回: the chip leaves the composer and the host takes the pick back (the card returns to the pick before, or to
      // none) and drops its draft note; the pick before, if it was waiting in the composer, comes back with its chip and draft.
      // The host failing puts this chip back. Already sent: nothing to take back, the page catches up.
      async function takeBack(o){
        // 从无到有的那一下：整件拿掉，和垃圾桶、手删同一条路（出「已删掉 · 恢复」；恢复后这颗撤销跟着回来，见下面 noteHidden）。
        // 换掉了前一张的那种是改回上一步，照旧。
        const whole=!o.old&&!o.oldId&&o.note?undoThing(sid,id,{source:'clapperboard-note:'+o.note}):null
        if(whole){fail();return whole.catch(fail)}
        setOffer(null);setBusy(true);fail()
        try{
          const r=await withdraw(sid,o.note?'clapperboard-note:'+o.note:null,()=>post('card.pick',{film:id,id:o.card,n:null,expected:{id:o.note,rev:o.rev||0}}))
          later.current=later.current.filter(x=>x.id!==o.oldId)
          if(o.old&&r.card?.locked?.noteId===o.old.r.id&&(r.card.locked.rev||0)===(o.old.r.rev||0))backChip(sid,o.old)
          setMine(m=>({...m,[o.card]:{locked:r.card?.locked||null}}))
          load(true);refreshList()
        }catch(e){
          if(e.code==='already_sent'||e.code==='stale'){
            setMine(m=>{const x={...m};delete x[o.card];return x});load(true)
          }
          if(e.code!=='already_sent')fail(e)
        }
        finally{setBusy(false)}
      }
      async function rejoin(){
        if(!sid||busy||!draft)return
        setBusy(true);fail()
        try{
          const data=await request('film',{id})
          const latest=data.notes?.find(n=>n.id===draft.id&&(n.rev||0)===(draft.rev||0))
          if(!latest||thingState(sid,latest,data.composing)!=='out'){setDraft(null);load(true);return}
          await post('composer.check',{film:id,id:draft.id,kind:'note',rev:draft.rev||0})
          const own=castChip(id,card,look,draft)
          putChip(sid,own.key,own.r,own.label)
          if(typeof chipLanded==='function'&&!await chipLanded(sid,'clapperboard-note:'+draft.id))throw chipStuck()
          setDraft(null);setToldAt({id:Date.now(),card:card.id,n:look})
        }catch(e){fail(e);load(true)}finally{setBusy(false)}
      }
      const face=c=>{const n=cardPicked(c);return cardSrc(id,c,n??0)}
      const faces=[...list.filter(c=>!cardDue(c)),...waiting].slice(0,3)
      const img=src=>h('img',{src,alt:'',draggable:false,onError:e=>{e.currentTarget.style.visibility='hidden'}})
      const set=span('cb-cards-state',icon('check'),t('已定'))
      const picked=card?cardPicked(card):null
      const see=n=>{setLook(n);setToldAt(x=>x&&x.n===n?x:null)}
      const step=d=>see((look+d+card.options.length)%card.options.length)
      const tiles=card?card.options.map((_,n)=>{
          const on=picked===n
          return btn(group(img(cardSrc(id,card,n)),on&&set),()=>see(n),'cb-cards-tile'+(on?' on':'')+(look===n?' look':''),
            {key:card.id+'/'+card.round+'/'+n,'aria-pressed':look===n,'aria-label':t('放大看第 {n} 张').replace('{n}',n+1)})
        }):
        list.map(c=>{
          const due=cardDue(c)
          return btn(group(img(face(c)),span('cb-cards-name',cut((cardKind[c.kind]?t(cardKind[c.kind])+' · ':'')+c.name)),due?span('cb-cards-state due',t('待选')):set),
            ()=>setOpen(c.id),'cb-cards-tile cb-cards-cast'+(due?' due':' on'),{key:c.id})
        })
      const say=card?words(card.say):''
      const dueWord=waiting.length>0?t('{n} 项待选').replace('{n}',waiting.length):''
      const shut=()=>setOpen(null)
      // The large picture over the stage: ‹ › go through the options, Esc or 收起大图 puts it away. Nothing is settled here.
      const large=card&&look!=null&&h('div',{ref:lookBox,className:'cb-cards-look',tabIndex:-1,onKeyDown:e=>{
          if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();e.stopPropagation();step(e.key==='ArrowLeft'?-1:1)}
          else if(e.key==='Escape'){e.stopPropagation();setLook(null)}
        }},img(cardSrc(id,card,look)),
        card.options.length>1&&btn(icon('back'),()=>step(-1),'cb-cards-arrow prev',tip('上一张','right')),
        card.options.length>1&&btn(icon('next'),()=>step(1),'cb-cards-arrow next',tip('下一张','left')),
        btn(group(icon('close'),t('收起大图')),()=>setLook(null),'cb-cards-shut'))
      // Under the large picture: the one button that settles it, and what the press did.
      const act=card&&look!=null&&div('cb-cards-act',
        !sid?span('cb-cards-is',t('找导演')):
        picked===look&&draft&&draft.id===lock?.noteId&&(draft.rev||0)===(lock.rev||0)?
          btn(t('加入要发的话'),rejoin,'cb-primary cb-cards-use',{disabled:busy,'data-act':'card-rejoin'}):
        toldAt&&toldAt.card===card.id&&toldAt.n===look&&picked===look&&(cardAt==='unsent'||cardAt==='queued')?h(SaidLive,{key:toldAt.id,at:cardAt}):
          picked===look?span('cb-cards-is',icon('check'),t('现在用的就是这张')):
          btn(t(picked==null?'就用这张':'换成这张'),()=>choose(card,look),'cb-primary cb-cards-use',{disabled:busy,'data-act':'card-use'}))
      return group(
        btn(group(h('span',{className:'cb-cards-faces'},faces.map(c=>h(Fragment,{key:c.id},img(face(c))))),span('cb-cards-word',t('设定')),
            dueWord&&span('cb-cards-due',' · '+dueWord),waiting.length>0&&h('i',{className:'cb-cards-dot'})),
          ()=>setOpen(open?null:'cast'),'cb-cards-stack'+(open?' cb-on':''),{ref:me,...tipOf(t('设定')+(dueWord?' · '+dueWord:t('：这部片里人物、地方和感觉的样子'))),'aria-expanded':!!open}),
        large,
        open&&h('div',{ref:panel,className:'cb-cards-panel'+(look!=null?' looking':''),onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();shut()}}},
          div('cb-cards-say',
            card?group(list.length>1&&btn(group(icon('back'),t('全部设定')),()=>setOpen('cast'),'cb-cards-seg',{'data-act':'card-all'}),
                h('b',{className:'cb-cards-title'},t('给『{name}』选一个样子').replace('{name}',card.name))):
              group(h('b',{className:'cb-cards-title'},t('设定')),span('cb-cards-sub',t('人物、地方和感觉的样子，导演每个镜头都照这些来。'))),
            span('cb-grow'),
            // Its chip deleted by hand (已删掉 · 恢复 above the composer): there is nothing left here for 撤销 to take back.
            offer&&!noteHidden(offer.note)&&h(Undo,{key:offer.key,act:()=>takeBack(offer),gone:()=>{setOffer(x=>x===offer?null:x);settle()}}),
            tool('close','关闭',shut,{...tip('关闭','left'),'data-act':'close'})),
          // 「点一张放大看」 is said until he has once looked at one large (21-say.js onceSeen).
          card&&look==null&&(!!say||!onceSeen('card-look'))&&div('cb-cards-quote',h(LampIcon,{lit:cardDue(card)}),say&&span('cb-cards-words',t('导演：')+say),
            !onceSeen('card-look')&&span('cb-cards-hint',t('点一张放大看，看中了再定。'))),
          act,
          div('cb-cards-tiles'+(card?'':' cast'),...tiles),
          error&&h(Notice,{err:error,onClose:fail})))
    }
    STYLES.push(`
.cb-view .cb-cards-stack{position:relative;flex:none;padding:0 8px;border-radius:16px}
.cb-view .cb-cards-stack.cb-on{background-color:var(--raise-2);color:var(--ink)}
.cb-cards-faces{display:flex;align-items:center;padding-left:10px}
.cb-cards-faces img{width:30px;height:30px;margin-left:-10px;border-radius:8px;object-fit:cover;background:var(--well);box-shadow:0 0 0 2px var(--stage)}
.cb-cards-stack:hover .cb-cards-faces img{box-shadow:0 0 0 2px var(--chip)}
.cb-view .cb-cards-stack{gap:6px;font-size:14px;font-weight:600;white-space:nowrap}
.cb-cards-due{font-weight:500;color:var(--lamp);margin-left:-6px}
.cb-cards-stack .cb-cards-dot{position:absolute;right:-4px;top:-4px;corner-shape:round}
.cb-cards-stack:has(.cb-cards-due) .cb-cards-dot{display:none}
.cb-cards-dot{width:14px;height:14px;border-radius:50%;background:var(--lamp);box-shadow:0 0 0 2.5px var(--stage)}
.cb-cards-panel{position:absolute;left:0;right:0;bottom:0;z-index:6;display:flex;flex-direction:column;padding:8px 16px;background:var(--stage);animation:cb-arrive 240ms var(--curve)}
.cb-cards-panel>:not(.cb-cards-tiles){flex:none}
.cb-cards-say{display:flex;align-items:center;gap:10px;min-height:44px}
.cb-cards-title{flex:none;font-size:16px;line-height:24px;font-weight:600;color:var(--ink);white-space:nowrap}
.cb-cards-sub{min-width:0;font-size:14px;line-height:20px;color:var(--sub);text-wrap:pretty}
.cb-cards-quote{display:flex;align-items:center;gap:8px;min-height:32px;margin-top:2px}
.cb-cards-quote .cb-bulb{flex:none;width:26px;height:28px;margin-left:-2px;color:var(--sub)}
.cb-cards-words{min-width:0;font-size:14px;line-height:22px;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cb-cards-hint{flex:none;font-size:13px;color:var(--sub);white-space:nowrap}
.cb-view .cb-cards-seg{flex:none;white-space:nowrap;height:44px;border:4px solid transparent;background-clip:padding-box;border-radius:999px;padding:0 14px 0 8px;gap:4px;background-color:var(--raise);color:var(--ink);font-size:14px}
.cb-cards-seg svg{width:16px;height:16px}
.cb-cards-say>.cb-tool{border-radius:50%;color:var(--sub)}
.cb-cards-tiles{display:flex;justify-content:center;gap:8px;margin-top:8px;flex:1 1 auto;min-height:0}
.cb-view .cb-cards-tile{position:relative;display:block;flex:0 1 232px;min-width:0;padding:0;border-radius:12px;background:var(--raise);overflow:hidden;color:var(--ink);
 transition:transform 140ms var(--curve),opacity 140ms var(--curve);animation:cb-arrive 200ms var(--curve)}
.cb-view .cb-cards-tile:not(:disabled):hover{background-color:var(--raise-2);transform:translateY(-2px)}
.cb-view .cb-cards-tile:disabled{opacity:1}
.cb-cards-tile img{display:block;width:100%;aspect-ratio:1.2;object-fit:cover;background:var(--well);pointer-events:none}
.cb-view .cb-cards-tile.on,.cb-view .cb-cards-tile.on:hover{background-color:var(--tint);box-shadow:0 0 0 2px var(--accent);color:var(--blue)}
/* 已定 / 待选: said in words on the picture's corner. */
.cb-cards-state{position:absolute;top:7px;right:7px;display:inline-flex;align-items:center;gap:3px;height:24px;padding:0 9px 0 6px;border-radius:12px;
 background:var(--accent);color:var(--white);font-size:13px;line-height:24px;font-weight:600}
.cb-cards-state svg{width:13px;height:13px}
.cb-cards-state.due{padding:0 9px;background:var(--lamp);color:var(--black)}
.cb-cards-name{display:block;height:36px;padding:0 8px;font-size:14px;line-height:36px;font-weight:500;text-align:center}
/* Looking at one large: it lies over the stage; the options below become a row of small ones, the one shown ringed. */
.cb-cards-look{position:absolute;z-index:4;left:0;right:0;top:var(--cb-look-top,62px);bottom:var(--cb-look-bot,0px);display:grid;place-items:center;
 padding:8px 64px;background:var(--stage);outline:0;animation:cb-pick-show 160ms var(--curve)}
.cb-cards-look>img{max-width:100%;max-height:100%;min-height:0;object-fit:contain;border-radius:12px;background:var(--well)}
.cb-cards-look{grid-template-rows:minmax(0,1fr)}
.cb-view .cb-cards-arrow{position:absolute;top:50%;translate:0 -50%;width:44px;height:44px;padding:0;border-radius:50%;background:var(--raise);color:var(--ink)}
.cb-view .cb-cards-arrow.prev{left:12px}
.cb-view .cb-cards-arrow.next{right:12px}
.cb-view .cb-cards-shut{position:absolute;top:8px;right:12px;height:36px;min-height:0;padding:0 12px 0 8px;gap:4px;border-radius:16px;background:var(--raise);color:var(--sub);font-size:13px}
.cb-cards-shut svg{width:15px;height:15px}
.cb-cards-act{display:flex;align-items:center;justify-content:center;gap:12px;min-height:48px;margin-top:2px}
.cb-view .cb-cards-use{min-width:132px}
.cb-cards-is{display:inline-flex;align-items:center;gap:6px;font-size:14px;color:var(--blue)}
.cb-cards-is svg{width:15px;height:15px}
.cb-cards-count{font-size:13px;color:var(--dim);font-variant-numeric:tabular-nums}
.cb-cards-panel.looking .cb-cards-tiles{margin-top:4px}
.cb-view .cb-cards-panel.looking .cb-cards-tile{flex:0 1 92px}
.cb-view .cb-cards-panel.looking .cb-cards-tile.look{box-shadow:0 0 0 2px var(--ink)}
.cb-cards-panel.looking .cb-cards-state{top:4px;right:4px;height:18px;padding:0 4px;font-size:0;gap:0}
@container (width < 610px){.cb-cards-words{font-size:14px}.cb-cards-name{font-size:13px}.cb-cards-sub{white-space:normal}.cb-cards-hint{display:none}.cb-cards-title{font-size:14px}
 .cb-cards-look{padding:8px 52px}.cb-view .cb-cards-arrow.prev{left:4px}.cb-view .cb-cards-arrow.next{right:4px}}
/* On a narrow board the entry folds by 85-head.js's steps; under 640 it is one picture whatever the head says. */
@container (width < 640px){
 .cb-view .cb-cards-stack{padding:0;justify-content:center}
 .cb-view .cb-cards-due{display:none}
 .cb-view .cb-cards-faces img:nth-of-type(n+2){display:none}
 .cb-view .cb-cards-stack:has(.cb-cards-due) .cb-cards-dot{display:block}
}
`)
    // Native composer. Reference insertion pattern from dsh-design-studio 2.10.0.
    /*
MIT License

Copyright (c) 2026 OrderG-X

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
    */
    // Composer chips. DSH sends text only: each chip spells itself out for the director and ends with
    // clapperboard-note:<id> / clapperboard-cut:<id>, which Host reconciles. One source per chip so the
    // chip can show its own picture; the history rule below turns the same block back into a chip.
    const legacy='clapperboard-note', sources=new Map()
    const old=ref=>'\n'+ref+'\n'
    const clip=text=>'\n\n'+text+'\n\n'
    const rel=(path,params)=>path+'?'+new URLSearchParams(params)
    const parse=ref=>{try{const r=JSON.parse(ref);return r&&typeof r==='object'?r:null}catch{return null}}
    const chipName=r=>'clapperboard-'+(['cut','ask','story','study'].includes(r.kind)?r.kind:'note')+':'+r.id
    const one=s=>String(s||'').replace(/\s*\n\s*/g,' ').trim()
    function blockOf(ref){
      if(!ref)return ''
      const r={...ref,words:one(ref.words),say:one(ref.say),q:one(ref.q),caption:one(ref.caption)}
      const ids=[r.shot&&'镜头 '+r.shot,r.version&&'版本 '+r.version].filter(Boolean).join('，')
      const place=[[r.caption&&'「'+r.caption+'」那一镜',r.at,r.where].filter(Boolean).join('，'),ids].filter(Boolean).join('；')
      if(r.kind==='ask')return r.what+'（'+place+'）：给这一镜出几种'+r.what+'的样子，用 clapperboard_samples 交回。\nclapperboard-ask:'+r.id
      // The line before the marker tells the director where to start (C3): its list gives the exact commands for this cut.
      if(r.kind==='cut')return '拼接（'+place+'）：'+r.say+(r.edl?'\n拼接单 '+r.edl:'')+'\n做法：先调 clapperboard_notes（action=list），照它给的命令合成、交片。\nclapperboard-cut:'+r.id
      if(r.kind==='story')return storyBlock(r)
      if(r.kind==='study')return `请先调 clapperboard_reference（id=${r.studyId||r.id}，rev=${r.studyRev}），看关键帧后分析这条参考好在哪里，哪些只是巧合；用同一工具把有证据的分段拍法交回板子。只分析，不生成、不发布。可以只学画风，不必提供商品，不编卖点。这次想学：${r.words}\n${chipName(r)}`
      if(r.retext)return '改字（'+place+'，第 '+r.retext.line+' 行）：'+r.words+(r.img?'\n改后的画面 '+r.img:'')+'\nclapperboard-note:'+r.id
      const head=r.final?'定稿（'+[r.final+' 那一版',ids].filter(Boolean).join('；')+'）':
        (r.q?'选择（'+r.q+'）':'意见'+(place?'（'+place+'）':''))+'：'+r.words
      return head+(r.img?'\n带圈图 '+r.img:'')+'\nclapperboard-note:'+r.id
    }
    const expectedDraft=n=>n?.state==='draft'&&n.thread?.at(-1)?.by!=='owner'?{id:n.id,rev:n.rev||0}:null
    async function serializeChip(ref){
      const r=parse(ref)
      if(r?.kind==='study'){
        const check=await request('reference',{film:r.film,rev:1})
        if(check.rev!==r.studyRev)throw Error(t('参考已更新，请重新加入'))
      }
      if(r?.kind==='ask'||r?.kind==='study'){
        // 两页同时恢复可能各拿到同一条。不能等下一次轮询清掉副本：发送前对账，
        // 再读别页刚写的排队记录。只认这一次请求的 id，不按镜头或画风拦下一次。
        const source=chipName(r),{delivered,film}=await request('film',{id:r.film})
        const sid=film?.director?.id||film?.session?.id||sidOfFilm(r.film) // 在原生对话里发时，板子可能没打开
        if(r.kind==='study'&&r.sid&&r.sid!==sid)throw Error(t('会话已变更，请重新加入'))
        if(delivered?.sources?.includes(source)||sentLocal(r.film).includes(source)||
          heldRows(r.film,sid,Date.now()).some(([key])=>key===source))throw Error(t(r.kind==='study'?'这次参考已发或排着，不用再发':'这次小样已发或排着，不用再发'))
        if(!delivered?.ok)throw Error(t('核对没成功，请稍后再发'))
      }
      if(r?.kind==='cut'){
        const check=()=>{
          const ct=cutNow.ct
          if(!r.sig||ct?.board===cutStore(r.film,r.version)&&(!ct.clips||ct.busy||cutSig(ct.clips)!==r.sig))throw Error('stale')
        }
        try{
          check()
          await post('composer.check',{film:r.film,id:r.id,kind:r.kind,version:r.version,sig:r.sig})
          check()
        }catch{throw Error(t('拼法还没对上，请重新加入再发'))}
      }
      if(r&&(r.kind==='story'||chipName(r).startsWith('clapperboard-note:'))){
        try{await post('composer.check',{film:r.film,id:r.id,kind:r.kind==='story'?'story':'note',rev:r.rev||0,
          ...(r.final?{final:r.version}:{}),...(r.retext?{retext:r.words}:{})})}
        catch{throw Error(t('这条在别处改过了，核对后再发'))}
      }
      return clip(blockOf(r)+(r?.rev&&r.kind==='note'?'@'+r.rev:''))
    }
    function ensureSource(name){
      if(sources.has(name)||!host)return
      try{
        sources.set(name,composerSource(name,{clipboardText:ref=>clip(blockOf(parse(ref))),serialize:serializeChip}))
      }catch(e){console.warn('[clapperboard] chip source',name,e)}
    }
    function insertChip(sid,r,label){
      // 一条参考可以多次提问。首次加入才分配请求号；恢复、队列编辑沿用原号，工具仍拿参考本身的 id。
      if(r.kind==='study'&&!r.studyId&&!r.label){
        const same=chipList(sid).find(c=>c.r?.kind==='study'&&c.r.film===r.film&&c.r.studyRev===r.studyRev&&c.r.words===r.words)
        if(same)return
        r={...r,sid,studyId:r.id,id:'s'+Date.now().toString(36)+Math.random().toString(36).slice(2,10)}
      }
      const source=chipName(r)
      ensureSource(source)
      // DSH would not learn what this chip says: it would go out as a bare name. Better not in at all.
      if(!sources.has(source))throw Error('composer')
      const input=chipInputOf(sid)
      if(!input){asideTell();throw Error('composer')}
      // The label rides in the ref too, so a chip taken out can be put back exactly as it was (backChip below).
      const ref=JSON.stringify({...r,label})
      // The same chip again changes nothing. The same note with new words replaces the old chip, or says it could not:
      // never the new picture with the old words left to go out.
      const there=input.state.getSnapshot().occurrences.find(o=>o.source===source)
      if(there){if(there.ref===ref)return;if(!dropChip(sid,source))throw Error('composer')}
      const reference={source,ref,label,clipboardText:clip(blockOf(r))}
      if(!composerPut(sid,reference))throw Error('composer')
      return revealChat(sid)
    }
    // ---- Which chip stands for what: this one place. A chip a board puts in carries what it is about in its own ref, its
    // key (story:<film>, cast:<film>:<card>, ask:<film>:<version>:<shot>:<look>, wall:<film>:<set>, recam:<film>:<version>:<shot>,
    // retext:<film>:<version>:<shot>:<line>), so a board that comes back after a remount or another film finds its chip in the
    // composer, never in its own memory. A chip's source (clapperboard-note:<id>) works as a key too. Putting a chip under a
    // key that is there replaces it; a chip that cannot come out stops the change before anything has moved.
    const chipKey=r=>r?.key||(r?.kind==='story'&&r.film?'story:'+r.film:'')
    // Our chips in his composer now: {source, r (the ref), label}.
    function chipList(sid){
      return composerChips(sid).filter(o=>o.source.startsWith('clapperboard-')&&o.source!==legacy).map(o=>{const r=parse(o.ref);return {source:o.source,r,label:o.label??r?.label??''}})
    }
    function chipAt(sid,key){
      if(!sid||!key)return null
      return chipList(sid).find(c=>c.source===key||chipKey(c.r)===key)||null
    }
    // Could the chip for this key come out now (true when there is none)?
    function chipFree(sid,key){
      if(!chipAt(sid,key))return true
      return composerFree(sid)
    }
    const chipStuck=()=>Object.assign(Error('composer'),{code:'composer'})
    // Out of the composer: what was there (to put back), or null. One that cannot come out throws and nothing changed.
    function takeChip(sid,key){
      const c=chipAt(sid,key)
      if(!c)return null
      if(!dropChip(sid,c.source))throw chipStuck()
      return c
    }
    // 放回一条，并读回来确认它真在输入口里（宿主的编辑器是异步落定的：最多等约半秒）。resolve true 才算放回了；
    // 插不进（发送途中、换片了、输入口不在）resolve false——调用方照实说，不许当成放回了。
    function chipLanded(sid,source){
      return new Promise(done=>{
        let n=0
        const look=()=>chipIn(sid,source)?done(true):++n>10?done(false):setTimeout(look,50)
        look()
      })
    }
    function backChip(sid,c){
      if(!sid||!c)return Promise.resolve(false)
      try{insertChip(sid,c.r,c.label)}catch(e){console.warn('[clapperboard] chip back',e);return Promise.resolve(false)}
      return chipLanded(sid,c.source||chipName(c.r))
    }
    // 输入口里的条是宿主的 composer 状态，不是 React 状态：在输入口里删掉一条（或加一条）不会重画我们。渲染时读它现状
    // 的地方（47-mark.js 的红点、70-viewer.js 的「加入」）由 Viewer 一处订阅：条真变了（只看 source）才 setState；
    // 打字不算（signature 不变），不打字时不动。
    // 冷换绑时 binding 还没有：Viewer 的 effect 先跑，Director 的 retain 后跑。那时订不上，就跟着 retainInfo（会话被
    // 驻留/放开时宿主会发）和 Director 的上报重试；拿到输入对象后先按当前快照核一次（这中间条可能已经变了）再订它。
    // 卸载退订；换 sid 重订；binding 被放开也退订，重新驻留再订。
    const chipAwake=new Set()
    // One listener that fails must not keep the others from waking; nothing of his is in here.
    function wakeChipInput(){chipAwake.forEach(fn=>{try{fn()}catch{}})}
    // Chips that left the composer with a message he sent (accepted by the host): the composer goes from its sending
    // phase back to plain and the chip is gone. Such a chip went out with his words — never a chip he deleted by hand, so
    // the lamp keeps counting it as his answer (✓ 用了) and never takes it back. Only a real message (sending, not a slash
    // command's submitting) counts; the tracked source holds until Host reconciles the note as sent.
    const chipSentOut=new Map(),chipPhase=new WeakMap()
    function chipSentOff(source){return chipSentOut.has(source)}
    const chipAccepted=new Map()
    // 一条跟着话离开输入口之后：'' 没发 | 'queued' 宿主收下了、还没证实到导演手里（排着）| 'sent' 到了。
    function chipWent(source){return chipAccepted.has(source)?'queued':chipSentOut.has(source)?'sent':''}
    // 每次输入口变动、每次后台回话都来这里走一遍。heard 是后台这一次回话（syncChips 给的）：{notes, asked 这次请求发出的时刻,
    // delivered, working 导演此刻在不在做}；只是输入口变了的时候没有 heard。判定只在 sendFate 那张表里（见下）。
    // chipSettled：哪一条的哪一轮已经说过「已发」——同一条同一轮只说一次。
    const chipSettled=new Map()
    function settleSends(sid,heard){
      const input=chipInputOf(sid),film=roomsLive.get(sid)
      let qt='',draft=''
      // The box is not held right now: judged without the queue this once, again on the next change or answer.
      try{const snap=input.state.getSnapshot();qt=queueText(snap);draft=snap.draft||''}catch{}
      const now=Date.now(),out={queued:[],sent:[],unsent:[]}
      if(film)heldLoad(film,sid,now)
      // 刷新之后：队列里躺着的我们的条照样认出来（不然它会被当成「没加入」，能再加一遍、发两遍）。带上它是第几轮。
      for(const m of qt.matchAll(/(clapperboard-(?:note|cut|ask|story|study):[A-Za-z0-9._-]+)(?:@(\d+))?/g))if(!chipAccepted.has(m[1])&&film){
        // 另页发的条可能在本页打开后才入队；沿用它的那一次收据。
        heldLoad(film,sid,now,m[1])
        if(!chipAccepted.has(m[1]))chipAccepted.set(m[1],{at:now,sid,film,rev:Number(m[2])||0,observer:true})
        chipSentOut.set(m[1],now)
      }
      for(const [source,e] of chipAccepted){
        if(e.sid!==sid||e.film!==film)continue
        let changed=false
        const held=queueHolds(qt,source),here=chipIn(sid,source)
        // 旧页手里的小样副本并不是「编辑」退回的。只有本次发送页亲眼见过条在队列、
        // 不在输入口，之后又回来了才算；恢复的条照常等回执或两次安静复查。
        if(held&&!here&&!e.observer)e.canEdit=true
        if(held&&!e.queuedAt){e.queuedAt=now;changed=true}
        if(!held&&e.queuedAt&&!e.leftAt){
          // 离开队列了。队列条画它的时候留下的记号作废（连同那段文字的缓存）。
          e.leftAt=now;changed=true;chipsSent.delete(source);blockMemo.text=null
          // 让后台对一次账（Room 听到就拉 film），隔一下再问；之后跟着 10 秒那一轮，直到分得清。
          for(const ms of [150,2600,5600,8600])setTimeout(()=>{if(chipAccepted.get(source)===e)emitThings({type:'check',sid,film:e.film})},ms)
        }
        const account=heard?roundAccount(source,e.rev||0,heard.notes,heard.delivered):''
        const step=sendFate(e,{held,here:here&&(!/^clapperboard-(ask|study):/.test(source)||e.canEdit),now,
          heard:heard?{asked:heard.asked,read:heard.delivered?.ok===true,working:!!heard.working,account}:null})
        e.quietAt=step.quietAt
        const fate=step.fate
        if((changed||fate!==e.fate)&&film&&!heldSave(film,sid,source,e,fate)){
          // 别页已结清或已重发。这份旧回话不能再回填，也不能把新的一次记成已发。
          chipAccepted.delete(source);chipSentOut.delete(source);continue
        }
        if(fate===e.fate)continue
        e.fate=fate
        if(fate==='queued')out.queued.push(source)
        else if(fate==='sent'){
          chipAccepted.delete(source)
          // 同一条同一轮只说一次「已发」。
          if(chipSettled.get(source)===(e.rev||0))continue
          chipSettled.set(source,e.rev||0);out.sent.push(source)
          if(!chipsSent.has(source)){chipsSent.add(source);setTimeout(()=>sentWatch.forEach(f=>f(source)))}
        }
        else if(fate==='unsent'){
          chipAccepted.delete(source);chipSentOut.delete(source);out.unsent.push(source)
          // 确实没到导演手里（表里第 4 行）：这件事回到「还没发」，条放回输入口。已经在输入口里的（他在队列条上点了
          // 「编辑」、那段话回来了）不再放；后台已经没有这条意见的也不放。
          if(e.chip&&account==='draft'&&!draft.includes(source)&&!chipIn(sid,source))
            Promise.resolve(backChip(sid,e.chip)).then(ok=>{if(ok===false)chipAside(sid,e.chip)})
        }
      }
      if(out.sent.length){draftSent(sid,out.sent);emitThings({type:'sent',sid,film,sources:out.sent})}
      if(out.queued.length)emitThings({type:'queued',sid,film,sources:out.queued})
      if(out.unsent.length)emitThings({type:'unsent',sid,film,sources:out.unsent})
    }
    // sendsOpen(sid) → {open 宿主收下了、还没分清去向的有几条, queued 其中已经照「排着」说的有几条}。「现在」那一行用：
    // 有 open 的时候它不拿自己看见的（队列变没变长）说「已发给导演」，有 queued 就说「排在导演手头这件事后面」——和
    // 「意见」那一行、板上原位那句话是同一个判定。
    function sendsOpen(sid){
      let open=0,queued=0
      for(const e of chipAccepted.values())if(e.sid===sid){open++;if(e.fate==='queued')queued++}
      return {open,queued}
    }
    // 宿主收下、还没分清去向的条记在浏览器本地（按片）：刷新之后还认得它。不然它既不在输入口、也不在队列里（点了「插话
    // 发送」之后就是这样），后台又还是草稿——「意见」里会变成「没加入」，能再加、再发一遍。一天以前的不要。
    const heldSeen=new Set()
    function heldRows(film,sid,now){
      try{return JSON.parse(localStorage.getItem('cb-held:'+film)||'[]').filter(([,e])=>e&&e.sid===sid&&now-e.at<86400000)}catch{return []}
    }
    function heldLoad(film,sid,now,only){
      const key=JSON.stringify([film,sid])
      if(!only&&heldSeen.has(key))return
      heldSeen.add(key)
      for(const [source,e] of heldRows(film,sid,now))
        if((!only||source===only)&&!chipAccepted.has(source)){chipAccepted.set(source,{...e,film,saved:true,observer:true,fate:'',quietAt:0});chipSentOut.set(source,now)}
    }
    // 只结这一条的这一次。重读最新账，保留别的会话、别的条；已加载的旧账只准改原行，
    // 不准添回已删的行。旧版没有 attempt，仍按时间和轮次核对。
    function heldSave(film,sid,source,e,fate){
      try{
        const key='cb-held:'+film,now=Date.now()
        const list=JSON.parse(localStorage.getItem(key)||'[]').filter(([,v])=>v&&now-v.at<86400000)
        const i=list.findIndex(([k,v])=>k===source&&v.sid===sid),old=list[i]?.[1]
        if(e.saved&&(!old||old.attempt!==e.attempt||old.at!==e.at||(old.rev||0)!==(e.rev||0)))return false
        if(fate==='sent'||fate==='unsent'){
          if(old)list.splice(i,1)
        }else{
          if(!e.saved)e.attempt=Math.random().toString(36).slice(2)
          const row={at:e.at,sid,attempt:e.attempt,rev:e.rev||0,queuedAt:e.queuedAt||0,leftAt:e.leftAt||0,
            chip:e.chip?{source:e.chip.source,r:e.chip.r,label:e.chip.label}:null}
          if(e.saved){row.queuedAt=old.queuedAt||row.queuedAt;row.leftAt=old.leftAt||row.leftAt}
          list[i<0?list.length:i]=[source,row]
        }
        if(list.length)localStorage.setItem(key,JSON.stringify(list));else localStorage.removeItem(key)
        e.saved=true
      }catch{}   // storage refused: this page still knows it is on its way; only a reload would ask Host afresh
      return true
    }
    // Which chips a send took along: the composer was sending (`prev.phase`) and has settled to plain, and chips that
    // were there while sending are no longer in its occurrences. A manual delete happens in plain; a slash command
    // settles from submitting. Pure so test/chip-send.test.js can run it.
    function chipSendLeft(prev,snapshot,sources){
      if(!prev||prev.phase!=='sending'||snapshot.phase!=='plain')return []
      const here=new Set(sources)
      return prev.sources.filter(source=>!here.has(source))
    }
    function trackChipSend(sid,input){
      const snapshot=input.state.getSnapshot(),chips=chipList(sid),sources=chips.map(c=>c.source),prev=chipPhase.get(input)
      for(const source of chipSendLeft(prev,snapshot,sources)){
        chipSentOut.set(source,Date.now())
      }
      // 为什么离开：只在 chipsLeft 判（见上）。发送途中不见的挂在 prev 里，落定再判。
      const live=!pageLeaving&&roomsLive.has(sid)&&chipInputOf(sid)===input
      const {left,carry}=chipsLeft(prev,{phase:snapshot.phase,sources,live},chipExpected)
      const was=new Map((prev?.chips||[]).map(c=>[c.source,c])),hand=[],sent=[]
      chipPhase.set(input,{phase:snapshot.phase,sent:snapshot.phase!=='plain'&&(snapshot.phase==='sending'||!!prev?.sent),
        sources:[...sources,...carry],chips:[...chips,...carry.map(x=>was.get(x)).filter(Boolean)]})
      for(const {source,why} of left){
        chipExpected.delete(source);chipBorn.delete(source)
        if(why==='sent'){chipSentOut.set(source,Date.now());chipAccepted.set(source,{at:Date.now(),chip:was.get(source),sid,film:roomsLive.get(sid),rev:was.get(source)?.r?.rev||0});sent.push(source)}
        else if(why==='hand'&&was.get(source))hand.push(was.get(source))
      }
      const now=Date.now()
      for(const source of sources)if(!chipBorn.has(source))chipBorn.set(source,now)
      for(const [source,at] of chipExpected)if(now-at>2000)chipExpected.delete(source)
      // 宿主收下了：到没到导演手里由 settleSends 判（'sent' / 'queued' / 'unsent' 事件从那里发），凭据是后台的对账——
      // 隔一下让 Room 去问一次（'check'），直到分清；之后跟着 10 秒那一轮。
      if(sent.length)for(const ms of [500,1700,4000,8000])setTimeout(()=>{if(sent.some(x=>chipAccepted.has(x)))emitThings({type:'check',sid,film:roomsLive.get(sid)})},ms)
      settleSends(sid)
      if(hand.length)handGone(sid,input,hand)
      if(left.length||!prev||prev.sources.length!==sources.length+carry.length){emitThings({type:'chips',sid,film:roomsLive.get(sid)});pendingWatch.forEach(f=>{try{f()}catch{}})}   // a list that fails to redraw is not his words
      keepDraft(sid,input)
      return JSON.stringify(sources)
    }
    // 输入口的订阅按会话只挂一份：板子、灯、Room 都要跟着条的进出重画，各登记一个重画函数（useChipRev）；最后一个走了才退订。
    // 以前三处各订各的，同一次变动 trackChipSend 走三遍。冷换绑时输入口后到：跟着 retainInfo / chipAwake 重订。
    const chipHubs=new Map()
    function chipHub(sid){
      let hub=chipHubs.get(sid)
      if(hub)return hub
      hub={subs:new Set(),input:null,stop:null,untie:null,seen:''}
      const tell=()=>hub.subs.forEach(f=>{try{f()}catch{}})   // redraws only
      hub.attach=()=>{
        const next=chipInputOf(sid)
        if(!next){if(hub.input){hub.stop?.();hub.stop=null;hub.input=null}return}
        if(next===hub.input)return
        hub.stop?.();hub.input=next
        hub.stop=next.state.subscribe(()=>{const now=trackChipSend(sid,next);if(now!==hub.seen){hub.seen=now;tell()}})
        // 订上时先核一次：从上次渲染到订上之间，输入口里的条可能已经变了。
        hub.seen=trackChipSend(sid,next);tell()
      }
      hub.close=()=>{hub.untie?.();chipAwake.delete(hub.attach);hub.stop?.();hub.stop=null;hub.input=null;if(chipHubs.get(sid)===hub)chipHubs.delete(sid)}
      chipHubs.set(sid,hub)
      hub.attach()
      hub.untie=composerWatch(sid,hub.attach)
      chipAwake.add(hub.attach)
      return hub
    }
    function useChipRev(sid){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>{
        if(!sid)return
        const hub=chipHub(sid)
        hub.subs.add(bump);bump()
        return ()=>{hub.subs.delete(bump);if(!hub.subs.size)hub.close()}
      },[sid])
    }
    // ================================================================== 一件事，和它在输入口里的那一条（ux-core）
    // 一条离开输入口只有五种原因，只在 chipsLeft 这一处判断（trackChipSend 每次输入口变动调它一次）：
    //   hand    他手删的（退格、悬停 ×、全选清空）                    → 这件事不要了：forgetThings
    //   program 程序拿走的（板上撤销 / 换内容：dropChip 不带 chipEl）  → 谁拿的谁收尾，别人不动
    //   sent    跟着他的话发出去了（sending → plain）                 → chipSentOut 记着，直到后台对上账
    //   command 一条 / 指令把这一行收走了（adjudicating / claimed / submitting → plain，中间没经过 sending）
    //                                                                  → 不是他删的，也没发出去：这件事留在板上，还是「没发」，
    //                                                                    「意见」里能再加回来
    //   unload  输入口不是原来那个了（换片、换绑、页面卸载）           → 什么都不做；没发的东西按片存着（keepDraft）
    // 输入口没落定（phase 不是 plain：宿主这时不让他改字）之前不见的先挂着（carry），落定了再判；途中经过 sending 的由调用方
    // 记在 prev.sent 里。一次不见好几条算一次（一组一起删、一起恢复）。纯函数，test/things.test.js 跑它。
    // ---- 宿主收下了 ≠ 导演收到了（fx-restore 4，r12 复核后重写成一张表）。
    // 他按了发送、宿主收下了这一条。它可能：直接进了导演这一轮；排进宿主的「下一轮」队列（导演正在做；队列条上能删、能改、
    // 能「插话发送」）；被插进当前这一轮（从队列里出去了，要到导演手头这一步做完才写进会话）；被他从队列里删掉。
    // 页面看得见的只有「在不在队列里」，所以板上的说法只有三种，按保守的规矩来：
    //   ┌────┬──────────────────────────────────────────────────────────────────────┬─────────────────────────┐
    //   │ 1  │ 还在宿主的队列里                                                       │ 排着                    │
    //   │ 2  │ 后台对这一轮记了账：已发（意见这一轮不是草稿了；要小样 / 拼法 / 故事在   │ 已发                    │
    //   │    │ delivered 里）                                                         │                         │
    //   │ 3  │ 这一条又在输入口里了（他在队列条上点了「编辑」，或发送没成、宿主把稿还回来）│ 还没发（不用放回）       │
    //   │ 4  │ 不在队列里、导演不在做了、之后读成了的对账仍说没到——而且隔 8 秒以上再读    │ 还没发，条放回输入口     │
    //   │    │ 一次还是这样（中间只要有一次「在做」或「没读成」就从头算）                │                         │
    //   │ 5  │ 其余一切（导演还在做、这次没读成会话、后台没答、刚离开队列不到 2 秒、     │ 排着                    │
    //   │    │ 说不清是第几轮）                                                       │                         │
    //   └────┴──────────────────────────────────────────────────────────────────────┴─────────────────────────┘
    // 说「已发」只认后台的记账；页面自己看见的（队列条的字、对话里画出来的那段、按名字记的 chipsSent）一律不作数——一条
    // 追评和它上一轮同名，队列条画的和对话里画的也分不出。说「撤下了」要 4 那一整行；宁可多说一会儿排着，也不说错已发、
    // 不把已经交给导演的条放回输入口让他再发一遍。纯函数，test/things.test.js 穷举这张表。
    function queueText(snapshot){try{return snapshot?.queue?.length?JSON.stringify(snapshot.queue):''}catch{return ''}}
    function queueHolds(text,source){
      if(!text||!source)return false
      for(let i=text.indexOf(source);i>=0;i=text.indexOf(source,i+1)){const c=text[i+source.length];if(c===undefined||!/[A-Za-z0-9._-]/.test(c))return true}
      return false
    }
    // 这一条在对话区里被画出来，不是「到了」的凭据（宿主的队列条也这么画它）。42-cut.js 还拿 chipsSent 当「该重读拼法了」的
    // 信号，所以刚被宿主收下、还没离开队列的不记。
    function sentUnproven(e){return !!e&&!e.leftAt}
    // 后台对这一条的这一轮怎么记的：'sent' 到了 | 'draft' 还没到 | 'none' 后台已经没有这条意见了 | '' 说不清（修订号对不上）。
    //   意见按 (id, 修订号) 认轮次：追评是同一个 id 的下一轮，上一轮「已发」不算这一轮的。
    function roundAccount(source,rev,notes,delivered){
      const m=/^clapperboard-note:(.+)$/.exec(source)
      if(!m)return (delivered?.sources||[]).includes(source)?'sent':'draft'
      const n=(notes||[]).find(x=>x.id===m[1])
      if(!n)return 'none'
      if((n.rev||0)!==rev)return ''
      return n.state!=='draft'?'sent':'draft'
    }
    // sendFate(e,o) → {fate, quietAt}
    //   e {at 宿主收下的时刻, queuedAt 第一次见它在队列里, leftAt 第一次见它离开队列, quietAt 第 4 行那段「安静」从哪次对账算起}
    //   o {held 在队列里, here 在输入口里, now, heard: null（这一次没有后台回话）| {asked 这次请求发出的时刻, read 这次读成了
    //      导演的会话, working 导演在做, account roundAccount 的结果}}
    //   fate 'wait' 刚收下不到 1.5 秒、队列还没说话（对外也是排着，只是先不发事件）| 'queued' | 'sent' | 'unsent'
    function sendFate(e,o){
      if(o.held)return {fate:'queued',quietAt:0}
      const h=o.heard
      if(h&&h.account==='sent')return {fate:'sent',quietAt:0}
      if(o.here)return {fate:'unsent',quietAt:0}
      const waiting=!e.queuedAt&&o.now-e.at<1500?'wait':'queued'
      if(!h)return {fate:waiting,quietAt:e.quietAt||0}
      const quiet=h.read&&!h.working&&h.asked>=(e.leftAt||e.at)+2000&&(h.account==='draft'||h.account==='none')
      if(!quiet)return {fate:waiting,quietAt:0}
      if(!e.quietAt)return {fate:waiting,quietAt:h.asked}
      return h.asked-e.quietAt>=8000?{fate:'unsent',quietAt:0}:{fate:waiting,quietAt:e.quietAt}
    }
    function chipsLeft(prev,now,expected){
      if(!prev)return {left:[],carry:[]}
      const here=new Set(now.sources),gone=prev.sources.filter(s=>!here.has(s))
      if(!gone.length)return {left:[],carry:[]}
      if(!now.live)return {left:gone.map(source=>({source,why:'unload'})),carry:[]}
      if(now.phase!=='plain')return {left:[],carry:gone}
      if(prev.phase==='sending'||prev.sent)return {left:gone.map(source=>({source,why:'sent'})),carry:[]}
      if(prev.phase!=='plain')return {left:gone.map(source=>({source,why:'command'})),carry:[]}
      return {left:gone.map(source=>({source,why:expected.has(source)?'program':'hand'})),carry:[]}
    }
    // 存下来的草稿里，哪几条已经不作数了（发掉了、删掉了）：连同它后面那个空格从字里拿掉，其余的条位置跟着挪。纯函数。
    function draftWithout(saved,dead){
      let text=String(saved?.text||''),shift=0
      const out=[]
      for(const r of [...(saved?.references||[])].sort((a,b)=>a.offset-b.offset)){
        const at=r.offset-shift
        if(!dead.has(r.source)){out.push({...r,offset:at});continue}
        const end=at+r.length+(text[at+r.length]===' '?1:0)
        text=text.slice(0,at)+text.slice(end);shift+=end-at
      }
      return {text,references:out}
    }
    // 一条是什么事（pending 的 kind）：note 圈注 | mark 回看点 | retext 改字 | recam 换个角度 | sample 小样 | card 设定 |
    // answer 灯里的回答 | final 定稿 | cut 我的拼法 | story 故事 | ask 要小样。纯函数。
    function thingOf(c){
      const m=/^clapperboard-(note|cut|ask|story|study):(.*)$/.exec(c.source)||[],r=c.r||{},key=String(r.key||''),type=m[1]||'note'
      const kind=type!=='note'?type:r.final?'final':r.retext?'retext':key.startsWith('recam:')?'recam':key.startsWith('wall:')?'sample':
        key.startsWith('cast:')?'card':r.decisionAt||r.q?'answer':r.words==='看的时候在这里点了一下'?'mark':'note'
      return {source:c.source,type,id:m[2]||r.id,kind,film:r.film,chip:c}
    }
    const chipExpected=new Map(),chipBorn=new Map(),roomsLive=new Map(),tabId=Math.random().toString(36).slice(2,10)
    let pageLeaving=false
    // 页面级的监听（离开 / 回来、同一浏览器里别的页的广播）跟着插件走：90-register.js 的 apply 里挂（ctx.effect），插件卸下
    // 或重载时一起摘掉——不然旧的那份还在替已经不在的板子回话。
    function pageListeners(){
      const hide=()=>{pageLeaving=true;for(const sid of keepers.keys())flushDraft(sid,true)},show=()=>{pageLeaving=false}
      try{window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show);window.addEventListener('storage',draftCleared);window.addEventListener('storage',startStored)}catch{}   // no window: a test
      openPeers()
      return ()=>{
        try{window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);window.removeEventListener('storage',draftCleared);window.removeEventListener('storage',startStored)}catch{}
        try{peers?.close()}catch{}   // closed already
        peers=null
      }
    }
    // ---- 这件事不要了 / 恢复。hiddenNotes：正在「已删掉 · 恢复」里的意见，各处读 notes 的地方（Viewer 一处过滤）当它没有，
    // 所以画面上的圈和字、胶片上的环 / 点 / T / 方块、刻度、「意见」里的行在他眼前同时消失，不等后台、不等轮询。
    const hiddenNotes=new Set(),thingWatch=new Set(),trashNow=new Map(),knownNotes=new Map()
    const noteHidden=id=>hiddenNotes.has(id)
    function emitThings(e){thingWatch.forEach(f=>{try{f(e)}catch(err){console.warn('[clapperboard] things',err)}})}
    // e.type: gone（刚删，分身先藏）| settled（后台答应了）| back（恢复了，或没删成补回来了）| purged（过期，真的清了）| begun（起始框刚给这部空片请来导演）| sent（条跟着话发出去了）| chips（输入口里的条变了）| peer（同一浏览器里别的页动了这部片）
    function onThings(f){thingWatch.add(f);return ()=>{thingWatch.delete(f)}}
    function useThings(fn,all){
      const [rev,bump]=React.useReducer(n=>n+1,0),ref=useRef(fn)
      ref.current=fn
      useEffect(()=>onThings(e=>{if(e.type==='chips'&&!all)return;bump();ref.current?.(e)}),[])
      return rev
    }
    // 「删掉这件事」，唯一的一条路。手删走到这里时条已经不在了；板上的删（「意见」里的垃圾桶、「还没发」清单）传
    // inComposer：条还在，后台答应了才拿走，后台拒删条不动、分身补回。chips 是 chipList 的项；不在输入口里的意见传
    // {source,r:{kind:'note',film,id},absent:true}。一次传几条是一组：一起消失，一条「已删掉 · 恢复」，一起回来。
    // 例外在这里，不在各功能里：我的拼法、故事只是「不发了」，他的编辑和后台那份待发稿都不动（板上的钮看条在不在，
    // 再按就是重新加入）。发过又追评的意见只退没发的那一轮。后台有一步没成：整组原样补回，条上说一句。
    function forgetThings(sid,chips,{inComposer=false}={}){
      const film=roomsLive.get(sid)||chips[0]?.r?.film
      if(!film||!chips.length)return Promise.resolve()
      if(inComposer)for(const c of chips)if(!c.absent&&!chipFree(sid,c.source))return Promise.reject(chipStuck())
      const items=chips.map(c=>({...thingOf(c),state:'going'})),notes=knownNotes.get(film)||[]
      for(const it of items)if(it.type==='note'){const n=notes.find(x=>x.id===it.id);if(!(n&&noteWentOut(n))){it.hid=true;hiddenNotes.add(it.id)}}
      let batch=trashNow.get(sid)
      if(!batch||batch.busy){batch={sid,film,items:[],work:Promise.resolve(),rev:0};trashNow.set(sid,batch)}
      batch.items.push(...items);batch.rev++;batch.error=null
      emitThings({type:'gone',sid,film,items})
      const mine=batch
      const work=mine.work.then(async()=>{
        try{
          for(const it of items){
            if(it.type!=='note'){it.state='gone';continue}
            try{it.trash=(await post('note.trash',{film,note:it.id,rev:it.chip.r.rev||0})).trash;it.state='gone'}
            catch(e){
              // 其实已经发出去了：不是删得掉的东西，它照「已发」算，别的照常。
              if(e.code==='already_sent'){it.state='sent';if(it.hid)hiddenNotes.delete(it.id);chipSentOut.set(it.source,Date.now())}
              else if(e.code==='stale'){
                // Only this stale chip is his to discard. Never trash or restore the newer draft.
                if(it.hid)hiddenNotes.delete(it.id)
                it.state='stale'
                if(inComposer)mine.error=e
              }
              else if(e.code==='note_not_found')it.state='gone'
              else throw e
            }
          }
          if(inComposer)for(const it of items)if(it.state==='gone'&&!it.chip.absent)dropChip(sid,it.source)
          mine.items=mine.items.filter(it=>it.state!=='sent'&&it.state!=='stale')
          if(mine.items.length)mine.error=null
          if(!mine.items.length&&!mine.error&&trashNow.get(sid)===mine)trashNow.delete(sid)
          emitThings({type:'settled',sid,film,items})
        }catch(e){
          // 没删成：把这一组补回原样，一项一项核。后台放回了、条也读得回来才算补回；有一项没补回（后台没答应，或条插不进）
          // 就留在小条里可再试，话照实说——不说「已放回」。
          const stuck=[]
          for(const it of items){
            let ok=true
            if(it.trash)try{await post('note.restore',{film,trash:it.trash});it.trash=null}catch(err){ok=false}
            if(ok&&it.hid){hiddenNotes.delete(it.id);it.hid=false}
            if(ok&&!inComposer&&!it.chip.absent&&!(await backChip(sid,it.chip))){ok=false;it.state='unplaced'}
            if(!ok)stuck.push(it)
          }
          mine.items=mine.items.filter(it=>!items.includes(it)||stuck.includes(it));mine.rev++
          // 板上删的：条没动过，谁删的谁说一句（它自己的「没成功」），这里不再说第二句。
          if(stuck.length)mine.error=Object.assign(Error('half'),{code:'half'})
          else if(!inComposer)mine.error=e
          else if(!mine.items.length&&trashNow.get(sid)===mine)trashNow.delete(sid)
          emitThings({type:'back',sid,film,items,failed:true})
          if(inComposer)throw e
        }
      })
      mine.work=work.catch(()=>{})
      return work
    }
    // 「恢复」：整件事原样回来（后台的草稿、墙上的勾、设定的锁、灯里的回答、条）。公共的一处，逐项给结果：
    //   ok       回来了，条读回来确认在输入口里（不在输入口里删的那种没有条，也算 ok）
    //   changed  这件事的位置上已经有新的了（同一面墙 / 同一项设定 / 同一道题 / 同一条拼法 / 故事又改过）：整件不恢复，什么都没写
    //   gone     没有可恢复的了（别的页已经删了它，或回收记录过期）：不补条
    //   retry    后台这次没答应（断网、读不到会话）：留在小条里，可再点
    //   unplaced 后台放回了，条没进输入口（发送途中、换了片）：留在小条里，可再放一次；板上它是「没加入」
    // 先看输入口：同一个业务键（chipKey：wall:… / cast:… / recam:… / story:…）上已经有另一条，就是他改选了。再问后台
    // （note.restore 写之前核，冲突回 trash_changed）。我的拼法 / 故事没有后台回收：放回之前用发送前那同一个检查
    // （composer.check）核它还是不是当前这一份。返回 [{source,result}]。
    async function restoreOne(sid,film,it){
      const c=it.chip,key=chipKey(c.r),there=!c.absent&&key&&chipAt(sid,key)
      if(there&&(there.source!==c.source||JSON.stringify({...there.r,label:undefined})!==JSON.stringify({...c.r,label:undefined})))return 'changed'
      if(it.state!=='unplaced'){
        if(it.type==='note'){
          if(!it.trash)return 'gone'
          try{await post('note.restore',{film,trash:it.trash});it.trash=null}
          catch(e){return e.code==='trash_changed'?'changed':e.code==='trash_gone'||e.code==='note_not_found'||e.code==='no_film'?'gone':'retry'}
        }else if(it.type==='cut'||it.type==='story'){
          const r=c.r||{}
          try{await post('composer.check',{film:r.film,id:r.id,kind:it.type,rev:r.rev||0,version:r.version,sig:r.sig})}
          catch(e){return e.code==='stale'?'changed':'retry'}
        }
      }
      if(it.hid){hiddenNotes.delete(it.id);it.hid=false}
      if(c.absent)return 'ok'
      if(await backChip(sid,c))return 'ok'
      it.state='unplaced'
      return 'unplaced'
    }
    async function restoreThings(sid){
      const batch=trashNow.get(sid)
      if(!batch||batch.busy)return []
      batch.busy=true;emitThings({type:'busy',sid,film:batch.film})
      await batch.work
      const {film,items}=batch,out=[]
      for(const it of items){
        let result
        try{result=await restoreOne(sid,film,it)}catch(e){console.warn('[clapperboard] restore',e);result='retry'}
        if((result==='changed'||result==='gone')&&it.hid){hiddenNotes.delete(it.id);it.hid=false}
        // 改选了的那一份回收记录用不上了：图现在就清（新的那条用着的图后台不会删）。
        if(result==='changed'&&it.trash)post('note.purge',{film,trash:it.trash}).catch(()=>{})
        out.push({source:it.source,result,it})
      }
      const left=out.filter(o=>o.result==='retry'||o.result==='unplaced').map(o=>o.it)
      const count=r=>out.filter(o=>o.result===r).length
      const code=count('retry')?'retry':count('unplaced')?'unplaced':count('changed')?'changed':count('gone')?'restore':''
      if(code)trashNow.set(sid,{sid,film,items:left,work:Promise.resolve(),rev:(batch.rev||0)+1,
        error:Object.assign(Error(code),{code,changed:count('changed'),back:count('ok')})})
      else if(trashNow.get(sid)===batch)trashNow.delete(sid)
      emitThings({type:'back',sid,film,items,results:out.map(({source,result})=>({source,result}))})
      return out.map(({source,result})=>({source,result}))
    }
    // 恢复过期：后台才真的清掉图。拼法和故事在后台的那份待发稿不动（他的编辑，换页、刷新都还在；没有条就不会发）。
    async function settleTrash(sid,batch){
      if(trashNow.get(sid)!==batch||batch.busy)return
      trashNow.delete(sid)
      emitThings({type:'purged',sid,film:batch.film,items:batch.items})
      await batch.work
      for(const it of batch.items)if(it.trash)post('note.purge',{film:batch.film,trash:it.trash}).catch(()=>{})
    }
    // 手删刚被认出来：先等一小下再动手——这一下里输入口换了（换片、换绑）、页面在走、或者条又回来了，都不算删。
    function handGone(sid,input,chips){
      setTimeout(()=>{
        if(pageLeaving||!roomsLive.has(sid)||chipInputOf(sid)!==input)return
        const gone=chips.filter(c=>!chipIn(sid,c.source)&&!chipSentOff(c.source))
        if(gone.length)forgetThings(sid,gone).catch(e=>console.warn('[clapperboard] forget',e))
      },80)
    }
    // 小条上的那句话，照实说（纯函数，test/things.test.js 跑它）。code 是这一组现在的状况：
    //   ''（刚删）| changed 已经改选了 | restore 没有可恢复的了 | retry 后台没答应 | unplaced 回来了但条没进输入口 |
    //   half 没删成、也没能全放回 | 其他 没删成，已放回
    function trashWords(code,n,e,t){
      const back=e?.back||0
      if(!code)return n>1?t('已删掉 {n} 条').replace('{n}',n):t('已删掉')
      if(code==='changed')return back?t('恢复了 {n} 条；另有 {m} 条这里已经改选了，没恢复').replace('{n}',back).replace('{m}',e.changed):t('这里已经改选了，没恢复')
      if(code==='restore')return t(back?'其余的恢复了；有的已经不在了':'恢复不了了')
      if(code==='retry')return t('没恢复成')
      if(code==='unplaced')return t('已恢复，但没放进输入口')
      if(code==='half')return t('没删成，也没能放回去')
      return t('没删成，已放回输入口')
    }
    // 「已删掉 · 恢复」：出在输入口正上方（条原来在的地方），约 6 秒，鼠标停着不消失。
    function Trashed({sid,conflict}){
      useThings()
      const batch=trashNow.get(sid),[held,hold]=useState(false),me=useRef(),[at,place]=useState(null)
      const code=batch?.error?.code,retry=code==='retry'||code==='unplaced'||code==='half'
      const key=batch?batch.rev+'/'+batch.items.length+'/'+!!batch.error+'/'+!!batch.busy:''
      // 上一条小条是在鼠标底下没的（点了恢复），收不到离开事件：新的一条从没按住算起；到点时鼠标正停在上面就不收。
      useEffect(()=>{hold(false)},[batch])
      useEffect(()=>{
        if(!batch||held||batch.busy)return
        const timer=setTimeout(()=>{
          if(me.current?.querySelector('.cb-trashed:hover'))return hold(true)
          // 没恢复成 / 没放回的那几项留着可再试：小条不自己收（收了就没有入口了），也不去清后台的回收记录。
          if(retry)return
          if(batch.items.length)settleTrash(sid,batch)
          else if(trashNow.get(sid)===batch){trashNow.delete(sid);emitThings({type:'purged',sid,film:batch.film,items:[]})}
        },batch.items.length?6000:4000)
        return ()=>clearTimeout(timer)
      },[batch,key,held])
      // 贴在输入口正上方、左边对齐。量自己现在落在哪、差多少就挪多少：外面哪一层带 transform（fixed 就不再按窗口算）也对得上。
      useLayoutEffect(()=>{
        const bar=me.current?.firstElementChild
        if(!bar)return
        const r=composerBox(me.current),b=bar.getBoundingClientRect()
        if(!r)return
        const dx=Math.round(r.left-b.left),dy=Math.round(r.top-8-b.height-b.top)
        if(dx||dy||!at?.ok)place(p=>({left:(p?.left||0)+dx,top:(p?.top||0)+dy,ok:true}))
      })
      if(!batch&&!conflict)return null
      const n=batch?.items.length||0,changed=code==='stale'||!batch&&conflict
      const say=changed?t('这条在别处改过了'):trashWords(code,n,batch?.error,t)
      const action=(label,onClick)=>h('button',{type:'button',disabled:!!batch?.busy,onClick,onFocus:()=>hold(true),onBlur:()=>hold(false),
        style:{all:'unset',cursor:'pointer',height:'24px',padding:'0 10px',borderRadius:'12px',background:'rgba(255,255,255,.16)',fontWeight:600}},t(label))
      return h('span',{ref:me,style:{display:'contents'}},h('span',{className:'cb-trashed',role:'status','data-cb-trashed':n,
        onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false),
        style:{position:'fixed',zIndex:40,left:(at?.left||0)+'px',top:(at?.top||0)+'px',display:'inline-flex',alignItems:'center',gap:'10px',
          height:'32px',padding:'0 6px 0 12px',borderRadius:'16px',font:'13px/1 inherit',whiteSpace:'nowrap',color:'#fff',background:'#26262a',
          border:'1px solid rgba(255,255,255,.14)',boxSizing:'border-box',boxShadow:'0 4px 16px rgba(0,0,0,.24)',visibility:at?.ok?'visible':'hidden'}},
        say,changed&&conflict?group(action('用新的',conflict.accept),action('删掉',conflict.remove)):(!batch?.error||retry)&&n>0&&action(code==='unplaced'?'放回输入口':code?'再试一次':'恢复',()=>restoreThings(sid))))
    }
    // ---- 没发的东西按片保存：输入口里没发的字和条，每次变动存到后台（POST composer，后写盖前写），换片、切版本、刷新、
    // 重开地址回来时放回输入口（输入口空着才放；已经发掉、删掉的条不放）。放回之前不存（空的输入口不是「他清空了」）。
    const keepers=new Map()
    // 同一部片开了两页：没发的东西只在一页的输入口里（先有的那页）。后开的那页先问一声（BroadcastChannel），有别的页正拿着
    // 就不往自己的输入口里放——不然同一条会躺在两个输入口里、能被发两遍；它从 GET film 的 composing 知道那些事「还没发」。
    const heldElsewhere=new Set()
    let peers=null
    function openPeers(){try{
      if(peers)return
      // Without it (an old browser) two pages of one film just do not know of each other, as before.
      peers=new BroadcastChannel('clapperboard-composer')
      peers.onmessage=e=>{
        const m=e.data||{}
        if(m.have&&m.to===tabId)heldElsewhere.add(m.have)
        // 别的页刚删了 / 恢复了 / 发了这部片的东西：这一页马上重读，不等 10 秒那一轮。
        if(m.changed&&m.tab!==tabId)emitThings({type:'peer',film:m.changed})
        // The same for the sentence in the start box (34-start.js): is this the window he is writing it in?
        if(m.words&&m.tab!==tabId&&sidOfFilm(m.words)&&startKept.get(m.words)?.text)peers?.postMessage({have:startKey(m.words),to:m.tab})
        if(!m.ask||m.tab===tabId)return
        const input=chipInputOf(sidOfFilm(m.ask))
        if(!input)return
        const x=input.state.getSnapshot()
        if(x.draft||x.occurrences.length)peers?.postMessage({have:m.ask,to:m.tab})
      }
    }catch{}}
    // ---- 没发的东西放在哪（fx-restore 3）
    // · 他在输入口里自己打的字：不进后台。宿主按会话留着自己的那份本地稿；宿主留不住的时候（见 NOTES-ux-core.md 的实测）
    //   由这一页存在浏览器本地（localStorage，键 = 片 + 会话 id：换绑到别的会话就读不到上一个会话的话），每次变动当场写，
    //   发送成功当场清。
    // · 哪几件事在输入口里：后台 composer.json（只有板子自己的条：source / ref / label），别的页靠它知道「还没发」。
    //   写入一次一个、带序号、失败就重试，直到后台答应；跟着话发出去的「要小样 / 拼法 / 故事」条同时报一笔 sent，
    //   后台和本地都记着，之后不管哪份旧稿都不许把它带回输入口。
    const draftBody=s=>({text:s.draft,references:s.occurrences.map(o=>({source:o.source,ref:o.ref,offset:o.offset,length:o.length,label:o.label,clipboardText:o.clipboardText}))})
    const ownChip=source=>isChipXSource(source)
    const ownChips=body=>body.references.filter(r=>ownChip(r.source)).map(r=>({source:r.source,ref:r.ref,...(typeof r.label==='string'?{label:r.label}:{})}))
    const draftKey=(film,sid)=>'cb-draft:'+film+':'+sid
    function localDraft(film,sid){
      try{const d=JSON.parse(localStorage.getItem(draftKey(film,sid))||'null');return d&&typeof d.text==='string'&&Array.isArray(d.references)?d:null}catch{return null}
    }
    // 本地那份稿接下来该是什么（纯函数，test/things.test.js 跑它）。had 现存的那份，tab 这一页：
    //   有内容 → 写，记上是这一页写的；写空（清空了 / 发出去了）→ 只清这一页自己写的那份——同一部片开着两页时，
    //   这一页清空不许把另一页还没发的字从本地抹掉。返回 had 本身 = 不动。
    function localNext(had,body,tab,sending,now){
      if(body&&(body.text||body.references.length))return {...body,tab,...(sending?{sending:now}:{})}
      return had&&had.tab&&had.tab!==tab?had:null
    }
    // true：存下了（或本来就不用动）；false：浏览器不让存，这段话只在这一页上——调用方不许当成存好了。
    function keepLocal(film,sid,body,sending){
      try{
        const had=localDraft(film,sid),next=localNext(had,body,tabId,sending,Date.now())
        if(next===had)return true
        if(next)localStorage.setItem(draftKey(film,sid),JSON.stringify(next))
        else localStorage.removeItem(draftKey(film,sid))
        return true
      }catch(e){console.warn('[clapperboard] draft not stored',e);return false}
    }
    // What did not go back into the box is stored along with what is in it now, so neither pushes the other out.
    const withAside=(k,body)=>!k.aside?body:body.text||body.references.length?{...body,aside:k.aside}:k.aside
    // 刷新、重开之后这一页的记号是新的，存着的那份还记着上一页：没有别的页拿着它（restoreDraft 问过了）时它归这一页，
    // 之后这一页清空 / 发掉才清得掉它（不认领的话，发出去的话会留在本地、下次重开又回到输入口——真窗口实测过）。
    function adoptLocal(film,sid){
      try{const had=localDraft(film,sid);if(had&&had.tab!==tabId)localStorage.setItem(draftKey(film,sid),JSON.stringify({...had,tab:tabId}))}catch{}   // still stored under the old mark: at worst it comes back once more
    }
    // 别的页把这份稿清掉了（它先写过、又清空或发掉了），而这一页的输入口里还有没发的东西：把这一页的再写回去——
    // 不然这一页不再改字就关掉，重开时字就没了。只在「被清掉」时写，两页都有内容时不抢。
    function draftCleared(e){
      if(!e||e.newValue!=null||!String(e.key||'').startsWith('cb-draft:'))return
      for(const [sid,k] of keepers)if(k.ready&&e.key===draftKey(k.film,sid))try{
        const body=draftBody(k.input.state.getSnapshot())
        if(body.text||body.references.length||k.aside)keepLocal(k.film,sid,withAside(k,body))
      }catch{}   // the box is being let go: what is in it was stored at its last change
    }
    // 后台对一次清单写入的回话算什么（纯函数）：'written' 记下了 | 'stale' 没写：同一页更晚的一次已经写了 |
    //   'foreign' 没写：片绑到别的会话了（不重试）| 'retry' 没成，过会儿再来。没写的那两种，这次带去的「已发」不许当成记下了。
    function composerAnswer(ok,status,doc){return ok?(doc&&doc.stale?'stale':'written'):status===409?'foreign':'retry'}
    // 发出去了的、没有意见可对账的条（要小样 / 拼法 / 故事）：本地也记一笔（后台那一笔万一没送到）。
    function sentLocal(film,add){
      try{
        const key='cb-sent:'+film,had=JSON.parse(localStorage.getItem(key)||'[]'),list=Array.isArray(had)?had:[]
        if(!add)return list
        localStorage.setItem(key,JSON.stringify([...new Set([...list,...add])].slice(-100)))
      }catch{}   // Host keeps the same list (composer.json `sent`); this is the second copy
      return []
    }
    // 后台只有条、没有字的时候（别的浏览器、本地清过）：照条的清单拼一份能放回输入口的稿。纯函数。
    function chipsDoc(chips,block){
      let text=''
      const references=[]
      for(const c of chips||[]){
        const clipboardText=block(c.ref)
        references.push({source:c.source,ref:c.ref,offset:text.length,length:clipboardText.length,label:c.label,clipboardText})
        text+=clipboardText+' '
      }
      return {text,references}
    }
    // 上次离开时存着的那份稿，现在哪些还能回输入口。纯函数（test/things.test.js 跑它）。
    //   doc.sending：离开的时候它正在发送。发没发出去只有意见能对账——里面有意见条、而且每一条在后台都还是草稿，才证明
    //   没发出去、可以放回；否则（已经有意见发掉了，或一条能对账的都没有）整份不放回，免得发过的原话再发一遍。
    //   dead：已经发掉 / 删掉 / 不是当前这一份的条，从稿里摘掉，字和别的条位置跟着挪。
    function draftToRestore(doc,dead,noteDraft){
      if(!doc)return null
      if(doc.sending){
        const notes=doc.references.filter(r=>r.source.startsWith('clapperboard-note:'))
        if(!notes.length||!notes.every(r=>noteDraft(r.source)))return null
      }
      const live=draftWithout(doc,dead)
      return live.text.trim()||live.references.length?live:null
    }
    let draftSeq=0
    function pushChips(sid,chips,leaving){
      const k=keepers.get(sid)
      if(!k)return
      if(chips)k.want={chips,seq:++draftSeq}
      if(!k.want||(k.flying&&!leaving))return
      const want=k.want,tomb=[...(k.tomb||[])]
      k.flying=true
      clearTimeout(k.retry)
      fetch(url('composer'),{method:'POST',headers:{'content-type':'application/json'},keepalive:!!leaving,
        body:JSON.stringify({film:k.film,sid,tab:tabId,seq:want.seq,chips:want.chips,sent:tomb,...(k.moved?{moved:true}:{})})})
        .then(async r=>{
          const answer=composerAnswer(r.ok,r.status,r.ok?await r.json().catch(()=>null):null)
          if(answer==='retry')throw Error('composer '+r.status)
          k.tries=0;if(k.want===want)k.want=null
          // 记下了，这次带去的「已发」才算交到了后台。没写的（stale）换个新序号再送一次；片绑到别的会话了（foreign）不再送，
          // 那几笔留在这一页（浏览器本地 cb-sent 里也有）。
          if(answer==='written')k.tomb=(k.tomb||[]).filter(x=>!tomb.includes(x))
          else if(answer==='stale'&&tomb.length&&!k.want)k.want={chips:want.chips,seq:++draftSeq}
        })
        .catch(()=>{k.tries=(k.tries||0)+1;if(keepers.get(sid)===k)k.retry=setTimeout(()=>pushChips(sid),Math.min(30000,500*2**k.tries))})
        .finally(()=>{k.flying=false;if(k.want&&k.want!==want&&keepers.get(sid)===k)pushChips(sid)})
    }
    function keepDraft(sid,input){
      const k=keepers.get(sid)
      if(!k||!k.ready||k.input!==input||pageLeaving||chipInputOf(sid)!==input)return
      const s=input.state.getSnapshot(),body=draftBody(s)
      // 正在发送：这份稿先标上「在发」。发成了输入口会空（下面清掉）；没发成它原样回来（下面改回普通的一份）；
      // 途中页面走了，回来时照 draftToRestore 判，不直接塞回去。
      if(s.phase==='sending'){if(!k.marked){k.marked=true;keepLocal(k.film,sid,withAside(k,body),true)}return}
      const sig=JSON.stringify(body)
      if(sig===k.last&&!k.marked)return
      k.last=sig;k.marked=false
      const lost=!keepLocal(k.film,sid,withAside(k,body))&&draftHas(body)
      if(lost!==!!k.unsaved){k.unsaved=lost;asideTell()}
      const chips=ownChips(body),csig=JSON.stringify(chips)
      if(csig!==k.chips||k.tomb?.length){k.chips=csig;pushChips(sid,chips)}
      pendingWatch.forEach(f=>{try{f()}catch{}})   // redraws only
    }
    // 这几条确实发出去了（trackChipSend 判的）：没有意见可对账的那几种记一笔，本地当场、后台跟着下一次写入。
    function draftSent(sid,sources){
      const k=keepers.get(sid),gone=sources.filter(x=>ownChip(x)&&!x.startsWith('clapperboard-note:'))
      if(!gone.length)return
      sentLocal(roomsLive.get(sid)||k?.film,gone)
      if(k){k.tomb=[...(k.tomb||[]),...gone];k.chips=null}
    }
    function flushDraft(sid,leaving){const k=keepers.get(sid);if(k?.want)pushChips(sid,null,leaving)}
    // `again`：上次没放回去的（k.aside），或后台那次没读到（k.unread），再来一次。返回后 k.aside 为空才是都放回去了。
    async function restoreDraft(sid,film,again){
      const input=chipInputOf(sid),was=keepers.get(sid)
      if(!input||was?.input===input&&(!again||!was.ready))return
      const kept=again&&was?.input===input?was.aside:null
      const k={film,input,ready:false,last:'',chips:'[]',aside:kept,...(again&&was?{tomb:was.tomb}:{})}
      keepers.set(sid,k)
      const mine=()=>keepers.get(sid)===k&&chipInputOf(sid)===input
      let free=true,saved=null,failed=false
      try{
        saved=await request('composer',{film})
        if(!mine())return
        let local=kept||localDraft(film,sid)
        if(!kept&&draftHas(local?.aside))k.aside=local.aside
        // 升级：旧 composer.json 里的字搬到本地一次。
        // 读回来确认真存进了本地，才告诉后台可以把文件里的字抹掉（moved）；存不进（存储满了 / 被禁用）就留在后台，下次再搬。
        if(!local&&saved.legacy){
          local={text:String(saved.legacy.text||''),references:(saved.legacy.references||[]).filter(r=>ownChip(r.source))}
          keepLocal(film,sid,local)
          k.moved=localDraft(film,sid)?.text===local.text
        }
        // 后台那份清单是别的会话的输入口写的：不拿来填这个会话的输入口。
        const doc=local||(saved.chips?.length&&(!saved.sid||saved.sid===sid)?chipsDoc(saved.chips,ref=>clip(blockOf(parse(ref)))):null)
        if(doc&&peers&&saved.tab!==tabId){
          heldElsewhere.delete(film)
          peers.postMessage({ask:film,tab:tabId})
          await new Promise(r=>setTimeout(r,200))
          if(!mine())return
          free=!heldElsewhere.has(film)
        }
        if(free&&local)adoptLocal(film,sid)
        if(free&&doc){
          const refs=doc.references,dead=new Set([...(saved.sent||[]),...sentLocal(film)].filter(x=>!x.startsWith('clapperboard-note:')))
          let notes=[]
          const studies=refs.filter(r=>r.source.startsWith('clapperboard-study:'))
          if(doc.sending||studies.length||refs.some(r=>r.source.startsWith('clapperboard-note:'))){
            const data=await request('film',{id:film})
            notes=data.notes||[]
            if(studies.length){
              const held=new Set(heldRows(film,sid,Date.now()).map(([key])=>key)),queue=queueText(input.state.getSnapshot())
              for(const r of studies){
                const ref=parse(r.ref)
                if(ref?.film!==film||ref.sid&&ref.sid!==sid||held.has(r.source)||queueHolds(queue,r.source)||data.delivered?.sources?.includes(r.source))dead.add(r.source)
              }
            }
            for(const r of refs){const m=/^clapperboard-note:(.+)$/.exec(r.source);if(m&&notes.find(n=>n.id===m[1])?.state!=='draft')dead.add(r.source)}
          }
          if(refs.some(r=>r.source.startsWith('clapperboard-cut:'))){
            // Host says null when there is none; an answer that did not come is not that: the chip is kept and tried again.
            const cut=await request('cut',{film})
            for(const r of refs)if(r.source.startsWith('clapperboard-cut:')&&!(cut?.state==='draft'&&r.source==='clapperboard-cut:'+cut.id))dead.add(r.source)
          }
          if(refs.some(r=>r.source.startsWith('clapperboard-story:'))){
            const story=await request('story',{film})
            for(const r of refs)if(r.source.startsWith('clapperboard-story:')&&!(story?.changes?.state==='draft'&&r.source==='clapperboard-story:'+story.changes.id))dead.add(r.source)
          }
          const live=draftToRestore(doc,dead,source=>notes.find(n=>'clapperboard-note:'+n.id===source)?.state==='draft')
          if(!mine())return
          const now=input.state.getSnapshot()
          const empty=!now.draft&&!now.occurrences.length,left=live&&!empty?draftMissing(live,now):live
          if(kept)k.aside=null
          if(!live){if(empty&&!k.aside)keepLocal(film,sid,null)}
          else if(empty){
            left.references.forEach(r=>ensureSource(r.source))
            if(composerFill(sid,left)!=='applied')k.aside=left
          }else if(left){
            // 他按了「放回输入框」，框里又已经有字：DSH 只收纯文字追加在后面，条随后一颗颗补。
            const words=draftWords(left),wrote=!!kept&&!!words&&composerFill(sid,{text:words,references:[]},true)==='applied'
            // 宿主已经把他打的字放回来了，条没回来：只把条补上，字不动。没补上的、和他现在写的对不上的字，留着给他看。
            const may=kept||!now.occurrences.some(o=>ownChip(o.source))
            const out=left.references.filter(r=>{
              if(!may||!ownChip(r.source))return false
              try{insertChip(sid,parse(r.ref),r.label);return false}catch(e){console.warn('[clapperboard] chip back',e);return true}
            })
            if(words&&!wrote)k.aside=draftWithout(left,new Set(left.references.filter(r=>!out.includes(r)).map(r=>r.source)))
            else if(out.length)k.aside=chipsDoc(out,ref=>clip(blockOf(parse(ref))))
          }
        }
      }catch(e){
        console.warn('[clapperboard] draft back',e);failed=true
        // 没读到后台，或放回时出错：存着的那份先留在一边，不许被他接下来打的字盖掉。
        if(mine()&&!k.aside){const doc=localDraft(film,sid);if(draftHas(doc)){const left=draftMissing(doc,input.state.getSnapshot());k.aside=left&&{...left,...(doc.sending?{sending:doc.sending}:{})}}}
      }
      finally{
        // 从这一刻的样子算起。别的页拿着草稿时，这一页空着的输入口不许把它存成「空」；读后台没读成（saved 是 null）
        // 也不许拿这一页的空清单去盖。除此之外把后台的清单对成这一页现在的样子（旧文件里的字也就此抹掉）。
        if(keepers.get(sid)===k){
          try{
            const body=draftBody(input.state.getSnapshot()),chips=ownChips(body)
            k.last=JSON.stringify(body);k.chips=JSON.stringify(chips)
            if(saved&&free&&(saved.legacy&&k.moved||saved.tab!==tabId&&(saved.chips?.length||chips.length)))pushChips(sid,chips)
          }catch{}   // the box went away in between: its next hold starts this over
          k.unread=failed
          if(again)k.last=''
          k.ready=true;trackChipSend(sid,input);asideTell()
        }
      }
    }
    // Room 用：这部片的板子在（roomsLive），输入口一到就把存着的放回去，走的时候把最后一笔存掉。
    function useDraftKeep(sid,film){
      useEffect(()=>{
        if(!sid)return
        roomsLive.set(sid,film)
        const go=()=>{restoreDraft(sid,film)}
        chipAwake.add(go);go()
        const untie=composerWatch(sid,go)
        return ()=>{chipAwake.delete(go);untie?.();flushDraft(sid,true);keepers.delete(sid);if(roomsLive.get(sid)===film)roomsLive.delete(sid)}
      },[sid,film])
    }
    // 后台的新回话到了（Room 每次拉 film）：输入口里指着「已经没有 / 已经发掉」的意见的条跟着走（别的页删了、发了）。
    // 只动这次请求发出之前就在输入口里的条（后来才加的，这份回话还不认识它）。对上账的不用再记「刚发出」。
    const knownVersions=new Map()
    // 输入口里哪几条「要小样 / 拼法 / 故事」导演其实已经收到了（后台在他的会话里读到了：GET film 的 delivered）。纯函数。
    // 同一个会话开着两页时，宿主会把整份草稿连条一起带进第二页；一页发了，另一页那条还在，再按发送就是同一个要求发两遍
    //（导演白出一轮小样）。意见条有后台的状态可对（下面），这三种只有这份凭据。只判这次请求发出之前就在的条。
    function deliveredHere(sources,delivered,born,asked){
      const went=new Set(delivered?.sources||[])
      return sources.filter(x=>/^clapperboard-(ask|cut|story|study):/.test(x)&&went.has(x)&&born(x)<asked)
    }
    function syncChips(sid,film,data,asked){
      knownVersions.set(film,data.versions||[])
      const notes=data?.notes||[]
      const before=knownNotes.get(film)
      knownNotes.set(film,notes)
      if(sid)settleSends(sid,{notes,asked,delivered:data.delivered,working:!!data.film?.work})
      for(const [source] of chipSentOut){const m=/^clapperboard-note:(.+)$/.exec(source),n=m&&notes.find(x=>x.id===m[1]);if(n&&n.state!=='draft')chipSentOut.delete(source)}
      if(!sid)return
      // Host answers again: what could not be read when the film was opened is put back now.
      if(keepers.get(sid)?.unread)restoreDraft(sid,film,true)
      for(const c of chipList(sid)){
        const m=/^clapperboard-note:(.+)$/.exec(c.source)
        if(!m||c.r?.film!==film||!(chipBorn.get(c.source)<asked)||hiddenNotes.has(m[1]))continue
        const n=notes.find(x=>x.id===m[1])
        if(/^(cast|wall):/.test(c.r?.key||'')&&(!n||n.state==='draft')&&typeof syncBoardChoice==='function'){syncBoardChoice(sid,c,notes);continue}
        if(n?.rev!==before?.find(x=>x.id===m[1])?.rev)emitThings({type:'revision',sid,film})
        // Not now (sending): Host's next answer finds it here still and takes it then.
        if(!n||n.state!=='draft')try{dropChip(sid,c.source)}catch{}
      }
      // 已经到导演手里的条：从这一页的输入口拿走（程序拿走，不是手删：不进「已删掉」），各处照「已发」显示，
      // 也记一笔，之后哪份旧稿都不再把它带回来。发送途中拿不动的（dropChip 回 false）下一次回话再来。
      const went=deliveredHere(chipList(sid).map(c=>c.source),data.delivered,x=>chipBorn.get(x),asked).filter(x=>{try{return dropChip(sid,x)}catch{return false}})
      if(went.length){
        for(const x of went)chipSentOut.set(x,Date.now())
        draftSent(sid,went);emitThings({type:'sent',sid,film,sources:went})
      }
    }
    // ---- 公共口子（下一批 ux-turn 的「你有 N 条还没发给导演」清单用；别的功能想知道一件事的状态也只问这里）
    // pending(filmId) → [{key,kind,say,see,remove}]：这部片现在在输入口里、还没发的每件事。key 是条的 source（稳定）；
    //   kind 见 thingOf；say 一句话（条上的字）；see 缩图地址（没有是 ''）；remove() 删掉这件事——和手删同一条路
    //   （各处分身同时消失，出「已删掉 · 恢复」，返回 Promise，后台拒删会 reject、什么都没动）。片子的板子不在这一页上时返回 []。
    // pendingWords(filmId) → 输入口里他自己打的、还没发的字（去掉条之后；没有是 ''）。
    // onPending(fn) → 退订函数：清单或那段字可能变了（条进出、发出、删、恢复、打字）就叫 fn()，不带参数，自己再调 pending。
    // removeThing(filmId,key) → 同 remove()。
    // undoThing / useOfferKept → 板上原位的「撤销」（见下）。
    // thingLive(sid,{source} | {key}) → 板上某一处刚「记下」的那件事，现在真到哪了（原位那句话、能不能撤，都从这里现算，
    // 不记在各处自己的状态里）：'unsent' 条在输入口里 | 'queued' 宿主收下了、排在导演手头这件事后面 | 'sent' 到了 |
    // '' 不在了（手删了、撤下了、从没加过）。key 是条的业务键（wall:… / cast:… / final:…），source 是条的名字。
    // 纯读；要跟着变就用 19-said.js 的 useThingLive。
    function thingLive(sid,what){
      const c=sid&&what?.key?chipAt(sid,what.key):null,source=c?.source||what?.source||''
      if(c||sid&&source&&chipIn(sid,source))return 'unsent'
      return source?chipWent(source):''
    }
    // thingState(sid,note,composing) → 一条意见现在是 'out' 没加入 | 'unsent' 还没发 | 'queued' 宿主收下了、排在导演手头这件事后面 |
    //   'sent' 已发 | 'fixed' 改好了。
    //   composing 是 GET film 回包里的 composing（别的页的输入口里有它也算「还没发」，不许当成没加入再加一遍）；
    //   刚跟着话发出去、后台还没对上账的也是 'sent'。
    const pendingWatch=new Set()
    const sidOfFilm=filmId=>{for(const [sid,film] of roomsLive)if(film===filmId)return sid;return null}
    function pending(filmId){
      const sid=sidOfFilm(filmId)
      if(!sid)return []
      return chipList(sid).filter(c=>!c.r?.film||c.r.film===filmId).map(c=>{
        const x=thingOf(c),see=c.r?.see?.[0]
        return {key:c.source,kind:x.kind,say:String((c.r?.retext&&c.r.label)||c.label||c.r?.words||c.r?.say||''),see:see?new URL('api/clapperboard.'+see,document.baseURI).href:'',
          remove:()=>forgetThings(sid,[c],{inComposer:true})}
      })
    }
    function pendingWords(filmId){
      const input=chipInputOf(sidOfFilm(filmId))
      if(!input)return ''
      const s=input.state.getSnapshot()
      return draftWithout({text:s.draft,references:s.occurrences},new Set(s.occurrences.map(o=>o.source))).text.trim()
    }
    // pendingKept(filmId) → 他写了、但不在输入口里的：放不回去的，或这里没有输入口、只存在浏览器里的。{words, notes}
    // pendingCount(filmId) → 上面三样一共几条：「现在」那一行、清单、板头「和导演说话」上的数，都是这一个。
    function pendingKept(filmId){
      const sid=sidOfFilm(filmId)
      // Judged gone though it can still be read: pending and pendingWords have it already.
      if(!sid||boxGone.has(sid)&&chipInputOf(sid))return {words:'',notes:0}
      const {words,notes}=keptOut(sid)
      return {words,notes}
    }
    function pendingCount(filmId){
      const kept=pendingKept(filmId)
      return pending(filmId).length+(pendingWords(filmId)?1:0)+kept.notes+(kept.words?1:0)
    }
    function onPending(fn){pendingWatch.add(fn);asideWatch.add(fn);return ()=>{pendingWatch.delete(fn);asideWatch.delete(fn)}}
    function removeThing(filmId,key){
      const sid=sidOfFilm(filmId),c=sid&&chipAt(sid,key)
      return c?forgetThings(sid,[c],{inComposer:true}):Promise.resolve()
    }
    // ---- 板上原位的「撤销」（刚加入的那件事旁边那颗，约 5 秒）。offer 是各功能交给板子的那个对象；它放进输入口的那一条
    // 记在 offer.source（条的名字）；圈和灯里的回答从 offer.note 认。不带 source 的撤销不是「把这件事整件拿掉」
    // （改回上一步、拿回扔掉的圈、收起的片），照旧走它自己的 act。
    function offerSource(o){return o?.source||(o?.note&&o.kind==='note'?'clapperboard-note:'+o.note:'')}
    // undoThing(sid,film,offer) → 按「撤销」= 和「意见」里的垃圾桶、输入口手删同一件事、同一条路（forgetThings）：各处分身
    // 同时消失，出「已删掉 · 恢复」。返回 Promise；返回 null = 这颗撤销不归这里（调用方走自己的 act）。
    // offer.absent：这件事不带条（回看点），照样进回收（要 offer.rev）。
    function undoThing(sid,film,o){
      const source=offerSource(o)
      if(!sid||!source)return null
      const c=chipList(sid).find(x=>x.source===source)
      if(c)return forgetThings(sid,[c],{inComposer:true})
      const m=/^clapperboard-note:(.+)$/.exec(source)
      return o.absent&&m?forgetThings(sid,[{source,r:{kind:'note',film,id:m[1],rev:o.rev||0},absent:true}]):null
    }
    // offerKept(kept,offer,e,chipThere) → 恢复之后「撤销」也回来，和刚加入时一样。纯函数（test/things.test.js 跑它）：
    //   这件事被拿掉（gone，不管从哪儿拿的）→ 把它的撤销收着、从板上撤下；它原样回来（back，逐项结果是 ok；没有逐项结果的是
    //   没删成补回来的，看条在不在）→ 再给一次（新的 id：它的 5 秒从头算）；过期清掉了（purged）→ 不留。
    //   kept 是收着的 {offer,source} 或 null；返回 {kept, drop 要不要把现在这颗撤下, give 要再给出的 offer 或 null}。
    function offerKept(kept,offer,e,chipThere,now){
      const has=source=>!!source&&(e.items||[]).some(it=>it.source===source)
      if(e.type==='gone'){const source=offerSource(offer);return has(source)?{kept:{offer,source},drop:true,give:null}:{kept,drop:false,give:null}}
      if(!kept||!has(kept.source))return {kept,drop:false,give:null}
      if(e.type==='purged')return {kept:null,drop:false,give:null}
      if(e.type!=='back')return {kept,drop:false,give:null}
      const r=e.results?e.results.find(x=>x.source===kept.source)?.result:kept.offer.absent||chipThere(kept.source)?'ok':''
      // 没恢复成 / 没放回输入口的还留在小条里可再试：撤销接着收着。
      if(r==='retry'||r==='unplaced')return {kept,drop:false,give:null}
      return {kept:null,drop:false,give:r==='ok'?{...kept.offer,id:String(kept.offer.id).split('~')[0]+'~'+now}:null}
    }
    function useOfferKept(sid,film,offer,setOffer){
      const kept=useRef(null),cur=useRef(offer)
      cur.current=offer
      useThings(e=>{
        if(e.film!==film)return
        const o=cur.current,next=offerKept(kept.current,o,e,source=>chipIn(sid,source),Date.now())
        kept.current=next.kept
        if(next.drop)setOffer(x=>x===o?null:x)
        if(next.give)setOffer(x=>x||next.give)
      })
    }
    function thingState(sid,n,composing){
      if(!n)return 'out'
      const source='clapperboard-note:'+n.id
      if(n.state!=='draft')return n.answer?.verdict==='fixed'?'fixed':'sent'
      if(chipSentOff(source))return chipWent(source)||'sent'
      if(sid&&chipIn(sid,source))return 'unsent'
      if(composing&&composing.tab!==tabId&&(composing.sources||[]).includes(source))return 'unsent'
      return 'out'
    }
    // In under its key, in place of the one there.
    function putChip(sid,key,r,label){
      if(!sid)throw chipStuck()
      const c=chipAt(sid,key)
      if(c&&c.source!==chipName(r)&&!dropChip(sid,c.source))throw chipStuck()
      insertChip(sid,{...r,key},label)
    }
    // 撤回 everywhere: the chip comes out first (or nothing starts), then the host; the host failing puts the chip back, so the
    // picture and the composer never tell two stories. `fn` gets what came out; its answer is returned.
    async function withdraw(sid,key,fn){
      const c=sid?takeChip(sid,key):null
      try{return await fn(c)}catch(e){if(c)Promise.resolve(backChip(sid,c)).then(ok=>{if(ok===false)chipAside(sid,c)});throw e}
    }
    // A change to the thing behind a chip, the same way: the old chip out, the host, then the new chip (what `fn` returns,
    // {r,label}, or none) in its place. Kept by the host but not let into the composer: the board stays as the host has it
    // and `fail` tells him the chip is missing.
    async function swapChip(sid,key,fn,fail){
      const next=await withdraw(sid,key,fn)
      if(next&&sid)try{putChip(sid,key,next.r,next.label)}catch(e){if(fail)fail(e);else throw e}
      return next
    }
    // A chip went in: the board brings the director's column out if it is folded, a closed drawer or behind 放大, so he
    // sees where it went. Each board registers how (Room); no feature has to remember to.
    const revealers=new Map()
    function revealChat(sid){revealers.get(sid)?.forEach(f=>{try{f()}catch(e){console.warn('[clapperboard] reveal',e)}})}
    // Chips seen going out: a message he sent shows our block again (textRule below). Only that counts as sent; a chip he
    // deleted by hand was never asked.
    const chipsSent=new Set(),sentWatch=new Set()
    const chipSent=source=>chipsSent.has(source)
    function onChipSent(f){sentWatch.add(f);return ()=>{sentWatch.delete(f)}}
    // A stored note as a chip: where it is in plain words, his words, and the picture he circled. A follow-up is where he
    // circled it this time: its own shot (Host keeps one per follow-up), the note's only when it has none.
    function noteRef(film,n,{caption,fps,size}){
      const last=n.thread?.findLastIndex(m=>m.by==='owner')??-1
      const m=last<0?n:n.thread[last],f=m.frame??n.frame,version=m.version||n.version
      const shot=(m.shot?.id!=null&&m.shot.id!==''?m.shot:n.shot)?.id
      return {kind:'note',film,id:n.id,rev:n.rev||0,version,shot,caption:caption||'',at:Number.isFinite(f)?time(f/fps):'',
        where:near(m.strokes||[],size),words:String(m.comment??m.text??'').trim(),img:m.imagePath||'',
        see:[m.image?rel('image',{film,note:n.id,...(last<0?{}:{n:last})}):shot!=null&&rel('thumb',{film,version,shot})].filter(Boolean)}
    }
    function Composer({sessionId,inputActions}){
      const [chips,set]=useState([])
      // 第一次有东西进了输入口还没发：说一次（17-guide.js，键 first-pending，指着输入口里那一条）。
      // 「已删掉 · 恢复」在的时候不说（两样都贴在输入口上方，会盖住）。
      useThings()
      const anyChip=chips.length>0&&!trashNow.has(sessionId)
      useEffect(()=>anyChip?firstTime('first-pending',composerFirstChip,
        t('记下了，还没发给导演。想好了按右下角的发送。')):undefined,[anyChip])
      useLayoutEffect(()=>{
        return composerHold(sessionId,inputActions)
      },[sessionId,inputActions])
      useLayoutEffect(()=>{
        const input=chipInputOf(sessionId)
        if(!input)return
        function read(){
          const list=input.state.getSnapshot().occurrences.filter(o=>o.source.startsWith('clapperboard-')&&o.source!==legacy)
          list.forEach(o=>ensureSource(o.source))
          set(prev=>prev.length===list.length&&prev.every((o,i)=>o.source===list[i].source&&o.ref===list[i].ref)?prev:list)
        }
        read()
        return input.state.subscribe(read)
      },[sessionId])
      useEffect(()=>composerHands(sessionId),[sessionId])
      const conflicts=chips.map(o=>{
        const r=parse(o.ref),n=knownNotes.get(r?.film)?.find(n=>n.id===r.id)
        const board=choiceConflicts.get(o.source)
        if(board)return {accept:async()=>{
          await post('composer.check',{film:r.film,kind:'note',id:board.r.id,rev:board.r.rev||0})
          if(chipAt(sessionId,r.key)?.source!==o.source)return
          putChip(sessionId,board.key,board.r,board.label);choiceConflicts.delete(o.source)
        },remove:()=>dropChip(sessionId,o.source)}
        if(n?.state!=='draft'||(n.rev||0)<(r.rev||0))return null
        if((n.rev||0)===(r.rev||0)&&(!r.final||n.decision?.final===r.version)&&
            (!r.retext||r.words==='『'+n.text?.from+'』→『'+n.text?.to+'』'))return null
        async function accept(){
          const follow=n.thread?.at(-1)?.by==='owner'
          const v=knownVersions.get(r.film)?.find(v=>v.label===(n.thread?.at(-1)?.version||n.version))
          if(!v)return
          if(!follow&&n.decision?.id){
            const fresh=await rebuiltAnswer(r.film,n,v)
            return insertChip(sessionId,fresh.r,fresh.label)
          }
          if(!follow&&n.kind==='text'){
            const {shots}=await request('shots',{film:r.film,version:n.version})
            const shot=shots.find(s=>s.id===n.shot.id)
            const next=retextRef(r.film,n,shot,v)
            if(!chipAt(sessionId,o.source))return
            return insertChip(sessionId,{...next,key:r.key},noteName(n,[shot],v.fps,t))
          }
          const next=follow?noteRef(r.film,n,{caption:'',fps:v.fps,size:v.size}):
            {kind:'note',id:n.id,film:r.film,rev:n.rev,version:n.version,final:stamp(v.at)}
          insertChip(sessionId,{...next,key:r.key},follow?next.words:r.label)
        }
        return {accept,remove:()=>dropChip(sessionId,o.source)}
      })
      return group(chips.length?h('style',null,chips.map(o=>chipCss(o.source,parse(o.ref))).join('\n')):null,h(Trashed,{sid:sessionId,conflict:conflicts.find(Boolean)}))
    }
    // Sent messages: our blocks read as the same chips again, the ids never show.
    let blockMemo={text:null,out:[]}
    function blocks(text){
      if(blockMemo.text===text)return blockMemo.out
      const out=[],gap=/\n{2,}/g
      let start=0,m
      function take(s,e){
        const body=text.slice(s,e),end=body.match(/\nclapperboard-(note|cut|ask|story|study):([A-Za-z0-9._-]+)(?:@\d+)?[ \t]*$/)
        if(!end)return
        // Sent messages keep the filename for their own round (notes/<id>.<n>.jpg).
        // Only pass the index to the image route, never the filesystem path.
        const image=body.match(/\n(?:带圈图|改后的画面) ([^\n]+)/)?.[1]
        const round=image?.split(/[/\\]/).pop().match(/^(.+)\.(\d+)\.jpg$/)
        out.push({start:s,end:e,kind:end[1],id:end[2],head:body.slice(0,body.indexOf('\n')),
          image:!!image,index:round?.[1]===end[2]?Number(round[2]):undefined})
        const source='clapperboard-'+end[1]+':'+end[2]
        // 「对话里出现过这条」是它到了导演手里的凭据——但宿主的队列条也用这条规则画排着的那段话。刚被宿主收下、还没离开
        // 队列的（chipAccepted 里没有 leftAt 的）不算；它离开队列之后对话里再画出来才算（真窗口实测过这个误认）。
        if(!chipsSent.has(source)&&!sentUnproven(chipAccepted.get(source))){chipsSent.add(source);setTimeout(()=>sentWatch.forEach(f=>f(source)))}
      }
      while((m=gap.exec(text))){take(start,m.index);start=m.index+m[0].length}
      take(start,text.length)
      blockMemo={text,out}
      return out
    }
    const textRule={id:'clapperboard',order:-15,match(text,from){
      for(const b of blocks(text)){
        const pre=text.slice(0,b.start).match(/\n+$/),post=text.slice(b.end).match(/^\n+/)
        const options=[pre&&b.start-pre[0].length>0?{id:'text',start:b.start-pre[0].length,end:b.start,data:{text:pre[0],display:' '}}:null,
          {id:'clapperboard',start:b.start,end:b.end,data:{kind:b.kind,id:b.id,head:b.head,image:b.image,index:b.index}},
          post&&b.end+post[0].length<text.length?{id:'text',start:b.end,end:b.end+post[0].length,data:{text:post[0],display:' '}}:null]
        for(const c of options)if(c&&c.start>=from)return c
      }
      return undefined
    }}
    function SentChip({node,sessionId}){
      const films=useFilms(),[bad,broken]=useState(false)
      const {kind,id,head='',image,index}=node.data||{}
      const i=head.indexOf('）：'),j=head.indexOf('：')
      const label=head.startsWith('改字（')?t('改字'):kind==='ask'?head.split('（')[0]:i>=0?head.slice(i+2):j>=0?head.slice(j+1):head.split('（')[0]
      const film=films?.find(f=>sidOf(f)===sessionId),ask=kind==='ask'&&/镜头 ([^，；）]+)，版本 ([^，；）]+)/.exec(head)
      const src=!film||bad?null:kind==='note'&&image!==false?url('image',{film:film.id,note:id,...(index!=null?{n:index}:{})}):ask?thumb(film.id,ask[2],ask[1]):null
      return h('span',{title:label,style:{display:'inline-flex',alignItems:'center',gap:4,maxWidth:'min(280px,100%)',minWidth:0,boxSizing:'border-box',padding:'0 4px',verticalAlign:'bottom',
        color:'var(--dsw-alias-state-business-primary)'}},
        src?h('img',{src,alt:'',onError:()=>broken(true),style:{width:32,height:18,objectFit:'cover',borderRadius:4,flex:'none',
          background:'var(--dsw-alias-bg-presentation-stage)'}}):h('span',{'aria-hidden':true},'@'),
        h('span',{style:{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',minWidth:0}},label))
    }
    function FixedChat(props){return props.renderSlot('conversation.session',{view:'chat'})}
    let welcomeSid
    function Welcome(){
      return div('cb-welcome',h(Wordmark,{act:()=>composerFocus(welcomeSid)}))
    }
    function ChatBody({sessionId,useSession,useConversation,useSessions,renderFactorySlot}){
      const session=useSession(s=>s)
      const active=useConversation(s=>s.activeTargets.size>0)||(!session.blank&&!session.awaitingFirstTurn)||session.running
      const blank=useSessions(s=>s.byId[sessionId]?.blank)
      const settling=!active&&!session.promptAttempted&&session.openState==='loading'&&blank!==true
      const hero=!active&&!session.promptAttempted&&(session.openState==='open'||blank===true)
      // Before the first word the column is ours: the host's own greeting (its mark, headline, badge and workspace
      // picker) stays off, and the name stands over the input instead.
      welcomeSid=sessionId
      return h(ChatSkin,{sessionId,hero},renderFactorySlot('conversation.content',{variant:'embedded',phase:settling?'settling':hero?'hero':'active',hero:false,
        onWorkspaceSelected:async()=>{}},{slots:{views:hero?Welcome:FixedChat}}))
    }
    // A film can reach the shelf before its exact conversation reaches the host catalog.
    // Re-read the catalog once, never substitute the selected chat or create another one.
    function holdDirector(sessions,sid,show,failed){
      let disposed=false,ref
      function connect(retry){
        if(disposed)return
        try{ref=sessions.retain(sid,{source:'clapperboard',facets:{conversation:true}})}
        catch{
          if(!retry){failed();return}
          Promise.resolve().then(()=>!disposed&&sessions.refresh()).then(()=>connect(false),()=>{if(!disposed)failed()})
          return
        }
        show(ref)
      }
      connect(true)
      return ()=>{disposed=true;ref?.release()}
    }
    function Director({sid,SessionProvider,renderSlot,focus}){
      const [session,set]=useState(),[attempt,retry]=useState(0),[trying,busy]=useState(false)
      useEffect(()=>{
        // A no can come back at once: 连接中… stands long enough to be read, or the press looks like nothing happened.
        let timer
        const until=Date.now()+(attempt?600:0)
        const drop=holdDirector(host.sessions,sid,ref=>{busy(false);set(ref);wakeChipInput()},()=>{set(null);timer=setTimeout(()=>busy(false),Math.max(0,until-Date.now()))})
        return ()=>{clearTimeout(timer);drop();wakeChipInput()}
      },[sid,attempt])
      useEffect(()=>{
        if(session&&focus){
          const frame=requestAnimationFrame(()=>composerFocus(sid))
          return ()=>cancelAnimationFrame(frame)
        }
      },[session,focus])
      if(session===null)return div('cb-lost',chatGlyph(),h('strong',null,t('没连上这部片的导演，仍可看片和直接改。')),btn(t(trying?'连接中…':'重新连接'),()=>{busy(true);retry(n=>n+1)},'',{disabled:trying}))
      return session&&group(h(ComposerHelp,{key:'help',sid}),h(SessionProvider,{key:'chat',session},renderSlot('clapperboard.chat',{})))
    }
    // Not under @scope, like the rest of what the board puts into this column: its rules stop at the column's edge.
    STYLES.push(`
 .cb-page .cb-lost{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:16px;text-align:center}
 .cb-page .cb-lost>svg{flex:none;width:32px;height:32px;color:var(--sub)}
 .cb-page .cb-lost>strong{margin-bottom:8px;font-size:16px;line-height:24px;font-weight:600;text-wrap:balance}
 .cb-page .cb-lost>button{all:unset;box-sizing:border-box;height:44px;padding:0 20px;border-radius:999px;background:var(--ink);color:var(--paper);font-size:14px;font-weight:600;cursor:pointer}
 .cb-page .cb-lost>button:not(:disabled):hover{background:color-mix(in oklab,var(--ink) 88%,var(--paper))}
 .cb-page .cb-lost>button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
 .cb-page .cb-lost>button:disabled{background:var(--chip);color:var(--sub);cursor:default}
`)
    function Bind({film,done}){
      const {data,error,reload}=useLoad('sessions',{})
      const [q,query]=useState(''),[issue,fail]=useState(),[busy,wait]=useState(false)
      async function select(session){
        if(busy)return
        wait(true);fail()
        try{
          await post(session?'film.update':'film.director',{film:film.id,session,expectedSession:null})
          await refreshList();done(true)
        }catch(e){
          if(e.code==='stale'){await refreshList();done(true)}else{wait(false);fail(e)}
        }
      }
      const create=btn(group(icon('add'),t(busy?'连接中…':'新建导演会话')),()=>select(),'cb-bind-new',{disabled:busy})
      const matches=data?.sessions.filter(s=>match(nameOf(s),q)),empty=matches&&!matches.some(s=>!s.takenBy)
      return div('cb-bind',h(Finder,{label:'找会话',q,set:x=>x!==null?query(x):!busy&&done()}),film.latest&&h(StartSaid,{film:film.id}),
        empty&&div('cb-bind-empty',t(q&&!matches.length?'没有匹配的会话':'没有可用的会话')),
        create,failure(issue||error,issue?null:reload),matches?.map(s=>s.takenBy?
          // A conversation already directing another film stays in the list, greyed, with that film's name.
          btn(span('cb-takeninfo',cut(nameOf(s)),span('cb-taken',t('《{f}》的导演').replace('{f}',s.takenBy))),null,'cb-takenrow',{key:s.id,disabled:true}):
          btn(cut(nameOf(s)),()=>select(s.id),'',{key:s.id,disabled:busy})))
    }
    function Void({film,home,talk,end,more,board,desk,setDesk}){
      // seed: what he put into the start box (34-start.js); the desk it opens begins with it.
      const [seed,plant]=useState(null),open=(name,from)=>{plant(from||null);setDesk(name)}
      const close=()=>{plant(null);setDesk(null)},ready=()=>{
        // As the thing's name his words are in the film. Any others wait for the director's box (useStartHand).
        if(desk==='studio'&&studioName(seed?.text))startDone(film.id)
        close();refreshList();emitThings({type:'peer',film:film.id})
      }
      useStartHand(film.id,sidOf(film),!!board&&!desk)
      const tools=board&&div('cb-tools',btn(t('拆参考试拍'),()=>setDesk('study'),'cb-series-open',{'data-tip':t('选视频，再用自己的图片试拍')}),btn(t('一张图做短片'),()=>setDesk('studio'),'cb-series-open'))
      return h('section',{className:'cb-view cb-void'},
        div('cb-head',home,cut(film.title),more,span('cb-grow'),h('span',{className:'cb-lamp','data-tip':t('导演有话时，这盏灯会亮'),'data-tip-at':'left'},h(LampIcon,{lit:false})),end),
        board,board&&h(TurnLine,{film,sid:sidOf(film),over:true,showChat:talk}),!board?h(FilmStart,{film,open,desk,talk:sidOf(film)?talk:()=>emitThings({type:'begun',film:film.id})}):div('cb-screen',div('cb-empty',h('i',{className:'cb-corner'}),h('i',{className:'cb-corner'}),h('i',{className:'cb-corner'}),h('i',{className:'cb-corner'}),
            h('svg',{viewBox:'0 0 776 436','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.2},
              h('circle',{cx:388,cy:218,r:130}),h('circle',{cx:388,cy:218,r:102}),h('path',{d:'M213 218H563M388 60V376'})),
            h(VoidSay,{film}))),board&&div('cb-desk',tools),
        desk==='try'&&h(TryDesk,{key:film.id,id:film.id,head:film.latest||null,seed:seed?.clips,close,ready}),
        desk==='study'&&h(ReferenceDesk,{id:film.id,sid:sidOf(film),seed,connect:talk,close,ready}),
        desk==='studio'&&h(SeriesStudio,{id:film.id,seed,close,ready}))
    }
    // A film poll that comes back the same keeps the value it had (no redraw). What hangs under the board still asks
    // Host whether it changed: each Room tells the parts under its own Viewer, through this. The empty stage has no
    // provider and polls its own row every 6 s.
    const FilmPoll=React.createContext(null)
    // Whether the start box is the one box here (startsHere, 32-split.js). A board docked beside a conversation has no column of its own: it stays.
    const StartsHere=React.createContext(true)
    function useFilmPoll(fn){
      const hub=React.useContext(FilmPoll),ref=useRef(fn)
      ref.current=fn
      useEffect(()=>{
        if(!hub)return
        const tick=()=>ref.current()
        hub.fns.add(tick)
        return ()=>hub.fns.delete(tick)
      },[hub])
    }
    function Room({film,back,slot,shell}){
      const [data,set]=useState(),[error,fail]=useState(),[chat,talk]=useState(false),[binding,bind]=useState(false)
      const [wide,expand]=useState(false),[focus,aim]=useState(film.latest||shell?.narrow||shell?.first?0:1)
      // If the director delivers a first cut while a local desk is open, keep the editor mounted until it closes.
      const [desk,setDesk]=useState(null)
      const room=useRef(),ticket=useRef(0),id=film.id,sid=sidOf(data?.film||film)
      const shown=useRef(null),hub=useRef(null)
      if(!hub.current)hub.current={fns:new Set()}
      // 条的去留在这里订一次（没有版本的空片也订得上）；没发的字和条按片存、回来放回（useDraftKeep）。
      useChipRev(sid)
      useDraftKeep(sid,id)
      useStartHand(id,sid,!desk&&!!data?.versions.length)
      async function pull(quiet){
        const token=++ticket.current,asked=Date.now()
        try{
          const next=await request('film',{id})
          if(token!==ticket.current)return
          syncChips(sidOf(next.film)||sid,id,next,asked)
          const same=!!quiet&&shown.current&&shown.current.id===id&&pollSame(shown.current.data,next)
          fail()
          if(!same){shown.current={id,data:next};set(next)}
          // Every answer (changed or not) sends the parts under the Viewer to ask after their own piece of the film:
          // inbox, cards, story and cut each keep what they show when their answer is the same, so only a real change
          // redraws. This replaces the old `useEffect(..., [data])` loads that needed a new data object every poll.
          hub.current.fns.forEach(fn=>fn())
        }catch(e){if(token===ticket.current)fail(e)}
      }
      function refresh(){return pull(false)}
      // 他自己这一页删了、恢复了、发了：马上问后台，不等 10 秒那一轮（发出的那条要后台对账，隔一下再问一次）。
      useThings(e=>{
        if(e.film!==id||e.type==='gone'||e.type==='busy')return
        if(e.type==='begun')return meet(n=>n+1)
        pull(false);refreshList()
        // The other page asks by itself every ten seconds; this only makes it sooner.
        if(e.type!=='peer'&&e.type!=='chips')try{peers?.postMessage({changed:id,tab:tabId})}catch{}
        if(e.type==='sent')setTimeout(()=>{if(roomsLive.get(sid)===id)pull(false)},1500)
      })
      useEffect(()=>{
        shown.current=null
        pull(false)
        const timer=setInterval(()=>{if(!document.hidden&&room.current?.offsetWidth)pull(true)},10000)
        return ()=>clearInterval(timer)
      },[id])
      function showChat(){
        if((room.current.closest('.cb-page')||room.current).clientWidth<768)room.current.querySelectorAll('.cb-board video').forEach(v=>v.pause())
        talk(true);aim(n=>n+1);expand(false);shell?.showChat()
      }
      // A chip went in from this board (any feature): the director's column comes out if it is folded, a closed drawer or
      // behind 放大. Where the board and the director take turns (under 768) the board stays: he is in the middle of it.
      const reveal=useRef()
      reveal.current=()=>{expand(false);shell?.showChat()}
      useEffect(()=>{
        if(!sid)return
        const f=()=>reveal.current?.(),set=revealers.get(sid)||new Set()
        set.add(f);revealers.set(sid,set)
        return ()=>{set.delete(f);if(!set.size&&revealers.get(sid)===set)revealers.delete(sid)}
      },[sid])
      // Nobody directs this film yet: no column for that. What was said in it stands at the end of the head, one quiet
      // button (the film has the width, and an empty film's start box the one primary); the column comes once there is one.
      const embedded=!!slot&&!!sid
      const bar=shell&&(sid?shell.bar:{...shell.bar,chat:btn(t(film.latest?'找导演':'选择已有会话'),()=>bind(true),'cb-bind-btn cb-bind-end')})
      // He started or chose one here: his words are waiting in its box, so the column opens on it, folded or not.
      const [met,meet]=useState(0)
      useEffect(()=>{if(met&&sid){meet(0);showChat()}},[met,sid])
      // In the page the films rail's switch stands where the way back used to be.
      const home=shell?shell.bar.rail:back&&tool('back','片库',back)
      return h(StartsHere.Provider,{value:shell?shell.first:true},h('div',{ref:room,className:'cb-room'+(embedded?' split':'')+(chat?' talking':'')+(wide?' wide':'')},
        embedded&&div('cb-tabs',home,btn(t('板子'),()=>talk(false),chat?'':'cb-on'),btn(t('对话'),showChat,chat?'cb-on':'')),
        div('cb-board',failure(error,refresh),
          !desk&&data?.versions.length?h(FilmPoll.Provider,{value:hub.current},h(Viewer,{data,refresh,sid,back,bar,wide,expand,showChat:embedded?showChat:shell?()=>bind(true):null})):
            desk||!film.latest?h(StoryVoid,{desk,setDesk,film,home,end:bar?.chat,talk:embedded?showChat:sid?()=>composerFocus(sid):()=>bind(true)}):group(div('cb-head',home),div('cb-blank')),
          !sid&&!shell&&btn(t('找导演'),()=>bind(true),'cb-bind-btn'),
          binding&&!sid&&h(Bind,{film,done:ok=>{bind(false);refresh();if(ok&&shell)meet(n=>n+1)}})),
        embedded&&shell?.gap,embedded&&div('cb-chat',h(Director,{...slot,key:sid,sid,focus}))))
    }
    function Page(props){
      return div('cb-page',h('style',null,CSS+STYLES.join('')),h(Shell,{slot:props}))
    }
    function Board({sessionId}){
      const films=useFilms(),film=films?.find(f=>sidOf(f)===sessionId),[error,fail]=useState()
      // Docked beside a conversation that directs no film: say so, and the way to the films.
      const open=()=>{fail();try{host.layout.selectPanel(PANEL_ID)}catch(e){console.warn('[clapperboard] panel',e);fail(e)}}
      return div('cb-page',h('style',null,CSS+STYLES.join('')),film?h(FilmGuard,{key:film.id},h(Room,{key:film.id,film})):
        films&&div('cb-nofilm',h('p',null,t('这个会话没有片子')),btn(t('打开看片板'),open,'cb-nofilm-act'),failure(error,open)))
    }
    // ------------------------------------------------------------------ DSH's composer, all of it behind this one file
    // Everything the board knows about DSH's input box is here: the official input (ctx.conversation.input), the two scoped
    // events, and the few marks it leaves in the page ([data-composer-input], [data-composer-chip], [data-composer-quote]).
    // The rest of the client calls the names below and never looks for itself, so a DSH that changes is mended in one place.
    //   read    chipInputOf(sid) · composerChips(sid) · chipIn(sid,source) · composerFree(sid) · composerWatch(sid,fn)
    //   write   composerPut(sid,reference) · dropChip(sid,source) · composerFill(sid,{text,references}) · composerSource(name,codec)
    //   go to   composerFocus(sid) · turnToComposer(sid,flash) · turnChatBottom()
    //   look    chipCss(source,ref) · composerBox(el) · composerFirstChip(page) · composerHands(sid) · composerHold(sid,actions)
    // The official interface comes first everywhere; what only the page can tell (where a quote sits, where the × is) is
    // marked as such. This file is read after 30-chat.js: nothing there may use these names while it loads, only when called.
    const editors=new Map()
    // A session's own input, or null: not held yet, let go, or a DSH that has no such thing.
    function chipInputOf(sid){
      try{
        const b=host.sessions.binding(sid)
        const input=b?.ctx&&host.conversation.input.for(b.ctx)
        return typeof input?.state?.subscribe==='function'?input:null
      }catch{return null}
    }
    // Every chip in it, the host's own too.
    function composerChips(sid){
      // Read while the session is being let go: nothing is there, and the next look finds it.
      try{return sid&&chipInputOf(sid)?.state.getSnapshot().occurrences||[]}catch{return []}
    }
    // Told when the session is held or let go (a cold film's input arrives late). Returns how to stop, or null.
    function composerWatch(sid,fn){
      // Without it the board still looks again whenever the director's column reports itself (wakeChipInput).
      try{return host.sessions.retainInfo?.(sid)?.subscribe?.(fn)||null}catch{return null}
    }
    // What a chip becomes when it is sent. One source per chip, for as long as the plugin lives.
    const composerSource=(name,codec)=>host.effect(()=>host.inputTriggers.registerSource({
      name,trigger:'@',order:1000,showGroupTitle:false,candidates:async()=>[],onPick:()=>undefined,codec}),'clapperboard: '+name)
    // The slot's own actions for this session's box (its caret), while the box is on the page.
    function composerHold(sid,actions){
      editors.set(sid,actions)
      return ()=>{if(editors.get(sid)===actions)editors.delete(sid)}
    }
    // One chip in at the caret's end: true only when DSH took it.
    function composerPut(sid,reference){
      const ctx=host.sessions.binding(sid)?.ctx,input=chipInputOf(sid)
      if(!ctx||!input)return false
      if(input.canInsertReferences?.()&&input.addReferences?.([reference]))return true
      const span=editors.get(sid)?.captureInsertion()
      return !!span&&ctx.bail(ctx,'slash/input-insert-reference',{reference,span:{...span,start:span.end}})===true
    }
    // A whole draft into the box: 'applied' | 'preserved' (there is a draft, it stays) | 'blocked' (sending) | 'missing' (no
    // such box, or DSH threw). Anything but 'applied': the words did not go in and are still the caller's to keep. `more` adds
    // the text after what he has there instead of leaving it out: plain text only, DSH takes no chips that way (add them one
    // by one, insertChip).
    function composerFill(sid,prompt,more){
      let took
      try{took=host.conversation.input.requestDraftInitialization(host.sessions.binding(sid),more?{prompt:prompt.text,whenDraftExists:'append'}:{prompt})}
      catch(e){console.warn('[clapperboard] draft in',e);return 'missing'}
      return took==='preserved'||took==='blocked'?took:'applied'
    }
    // Sends what stands in the box, as his press on its arrow does. False: it did not leave, and waits there for that arrow.
    // A box DSH has blocked (no model, a session that is gone) is not pressed; it says so itself.
    function composerSend(sid){
      try{
        const input=chipInputOf(sid)
        if(typeof input?.submit!=='function'||input.canInsertReferences?.()===false)return false
        input.submit('queue','click')
        const s=input.state.getSnapshot()
        return s.phase!=='plain'||!s.draft
      }catch(e){console.warn('[clapperboard] send',e);return false}
    }
    // Nothing in the box: no words, no chips, no files.
    function composerEmpty(sid){
      const s=chipInputOf(sid)?.state.getSnapshot()
      return !!s&&!s.draft&&!s.occurrences.length&&!(s.attachmentIds||[]).length
    }
    // Has this director heard a word yet? true / false as DSH has it, undefined while DSH does not know the session.
    function composerSpoken(sid){
      try{
        const s=host.sessions.binding(sid)?.session?.getSnapshot?.()
        if(s&&(s.promptAttempted||s.running||s.awaitingFirstTurn))return true
        const blank=host.sessions.list.getSnapshot().byId[sid]?.blank??(s?.openState==='open'?s.blank:undefined)
        return blank===undefined?undefined:!blank
      }catch{return undefined}
    }
    function composerSpokenWatch(sid,fn){
      const offs=[];let held=null
      const hold=()=>{
        const session=host.sessions.binding(sid)?.session
        if(session!==held){held=session;offs[0]?.();offs[0]=session?.subscribe?.(fn)}
        fn()
      }
      try{offs[1]=composerWatch(sid,hold);offs[2]=host.sessions.list?.subscribe?.(fn);hold()}catch(e){console.warn('[clapperboard] first word',e)}
      return ()=>offs.forEach(off=>off?.())
    }
    // Is there a box here we can still put things into? Not about this moment (sending, no caret): about whether DSH has it.
    function composerThere(sid){
      const input=chipInputOf(sid)
      return !!input&&(typeof input.addReferences==='function'||editors.has(sid))
    }
    // DSH's own page for this session, where its own box is. uiWorkspace is asked for once and may come later or never.
    let openChat=null,openAsked=false
    function composerReach(){
      if(openAsked||typeof host?.inject!=='function')return
      openAsked=true
      host.inject(['uiWorkspace'],scope=>{
        openChat=sid=>scope.uiWorkspace.openSession(sid)
        scope.effect?.(()=>()=>{openChat=null},'clapperboard: open chat')
      })
    }
    // ---- What he wrote that is not in the box. It is stored next to the draft (`aside`, so what he types now cannot push it
    // out) and shown over the director's column (ComposerHelp, 33-composer.js) until it is in or he puts it away.
    //   k.aside  the draft that did not go in · k.unsaved  this browser refused to store what is in the box
    const asideWatch=new Set()
    const asideTell=()=>asideWatch.forEach(f=>f())
    // Sessions where no box has turned up for a while (ComposerHelp looks). What he wrote there is only in this browser's store.
    const boxGone=new Set()
    // What he wrote that is not in the box: put aside, or only stored. {docs, words, notes: how many chips}
    function keptOut(sid){
      const gone=boxGone.has(sid),film=roomsLive.get(sid),local=gone&&film?localDraft(film,sid):null
      const docs=(gone?[local,local?.aside]:[keepers.get(sid)?.aside]).filter(draftHas)
      return {docs,words:docs.map(draftWords).filter(Boolean).join('\n'),notes:docs.reduce((n,d)=>n+d.references.length,0)}
    }
    const draftHas=doc=>!!doc&&(!!doc.text?.trim()||doc.references?.length>0)
    const draftWords=doc=>draftWithout(doc,new Set(doc.references.map(r=>r.source))).text.trim()
    const flat=text=>String(text||'').replace(/\s+/g,'')
    // Which part of `doc` the box does not hold: his words when they are not in it, and the chips that are not there.
    function draftMissing(doc,s){
      const here=draftWithout({text:s.draft,references:s.occurrences},new Set(s.occurrences.map(o=>o.source))).text
      const left=draftWithout(doc,new Set(s.occurrences.map(o=>o.source))),words=draftWords(left)
      if(words&&!flat(here).includes(flat(words)))return left
      return left.references.length?chipsDoc(left.references,ref=>clip(blockOf(parse(ref)))):null
    }
    function setAside(sid,doc){
      const k=keepers.get(sid)
      if(!k)return
      // One pile: a second thing that could not go in joins the first.
      const old=k.aside
      k.aside=!draftHas(doc)?null:old&&doc!==old?{text:old.text+'\n'+doc.text,references:[...old.references,
        ...doc.references.map(r=>({...r,offset:r.offset+old.text.length+1}))]}:doc
      k.last='';keepDraft(sid,k.input);asideTell()
    }
    // One chip that came back from the queue and could not be put in again.
    const chipAside=(sid,c)=>setAside(sid,chipsDoc([{source:c.source||chipName(c.r),ref:JSON.stringify({...c.r,label:c.label}),label:c.label}],ref=>clip(blockOf(parse(ref)))))
    function composerFocus(sid){
      // No box to put the caret in is no loss: he clicks it himself.
      try{chipInputOf(sid).focus();return true}catch{return false}
    }
    // Take one of our chips back out of the composer (and the space after it). The composer counts every chip as one
    // character; quotes are chips it does not list, so with a quote in the draft this gives up rather than guess.
    const chipIn=(sid,source)=>{
      try{return host.conversation.input.for(host.sessions.binding(sid).ctx).state.getSnapshot().occurrences.some(o=>o.source===source)}catch{return false}
    }
    // Where the chip sits in the editor's detect coordinates (text as typed, each chip / quote / decorator one slot,
    // one newline between blocks), read off the live editor DOM. Only needed when the draft holds a host quote (`>`
    // lines in clipboard text), where dropChip's clipboard-offset arithmetic below cannot fold back on its own.
    function chipDomSpan(chipEl){
      const root=chipEl?.closest?.('[data-composer-input]')
      if(!root||!root.contains(chipEl))return null
      let pos=0,start=-1,next=''
      const take=ch=>{if(start>=0&&next===''&&ch!=='')next=ch;pos+=ch.length}
      const walk=node=>{
        if(node.nodeType===3)return take(node.nodeValue||'')
        if(node.nodeType!==1)return
        if(node===chipEl){start=pos;pos+=1;return}
        if(node.hasAttribute('data-composer-chip')||node.hasAttribute('data-composer-quote'))return take('\uFFFC')
        if(node.tagName==='BR')return take('\n')
        for(const c of node.childNodes)walk(c)
      }
      let first=true
      for(const b of root.childNodes){
        if(b.nodeType===1){if(!first)take('\n');first=false;walk(b)}
        else if(b.nodeType===3)walk(b)
      }
      return start<0?null:{start,end:start+1+(next===' '?1:0)}
    }
    // 退格一下就删我们的条。宿主在每一条后面垫一个空格：光标停在那个空格之后，第一下退格只吃掉空格，第二下才删条。
    // 宿主对自己「引用的话」是一下连空格带引用一起删（它的 deleteAdjacentQuote：光标在以空格开头的文字节点第 1 位、
    // 前一个是引用），对条没有这一步；这里给我们自己的条补上同一个判法，别的一概不管：
    //   输入法正在组字、带修饰键（按词 / 按行删）、有选区、光标不在那个位置、前一个不是我们的条 → null，宿主照旧。
    // 只认出来，不拦这一下：宿主照常删掉空格，调用方随后把条拿走。纯函数（test/chip-x.test.js 跑它）。
    function chipBeforeCaret(e,sel){
      if(!e||e.key!=='Backspace'||e.isComposing||e.keyCode===229||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||e.defaultPrevented)return null
      if(!sel||!sel.isCollapsed)return null
      const n=sel.anchorNode
      if(!n||n.nodeType!==3||sel.anchorOffset!==1||!/^[ \u00a0]/.test(n.data||''))return null
      // 文字节点可能直接挨着条，也可能包在宿主的一层 span 里（那一层只有这一个文字节点时才往外看）。
      let prev=n.previousSibling
      if(!prev&&n.parentNode&&n.parentNode.childNodes.length===1&&!n.parentNode.hasAttribute?.('data-composer-input'))prev=n.parentNode.previousSibling
      if(!prev||prev.nodeType!==1)return null
      const source=prev.getAttribute('data-composer-chip')
      return source&&isChipXSource(source)?prev:null
    }
    function dropChip(sid,source,chipEl){
      const ctx=host?.sessions.binding(sid)?.ctx
      if(!ctx)return true
      const input=host.conversation.input.for(ctx),s=input.state.getSnapshot()
      const o=s.occurrences.find(x=>x.source===source)
      if(!o)return true
      if(s.phase!=='plain')return false
      // 带 chipEl 的是他点了 ×（手删）；不带的是程序拿走：先登记（chipsLeft 认它是 program），再自己去输入口里找这
      // 一条的元素——有宿主的「引用」时也能照位置拿走，不再放弃。
      const byHand=!!chipEl
      if(!byHand){
        chipExpected.set(source,Date.now())
        // Not on the page is fine: without a quote in the draft its place is counted from the draft instead.
        try{chipEl=[...document.querySelectorAll('[data-composer-input] [data-composer-chip]')].find(el=>el.getAttribute('data-composer-chip')===source)||null}catch{}
      }
      const out=dropChipAt(ctx,input,s,o,source,chipEl)
      if(!out&&!byHand)chipExpected.delete(source)
      return out
    }
    function dropChipAt(ctx,input,s,o,source,chipEl){
      let span
      const root=chipEl?.closest?.('[data-composer-input]')
      if(root&&(root.querySelector('[data-composer-quote]')||chipsQuoted(s))){
        // A host quote is in the draft (or a `>` line the clipboard fold cannot trust): read this chip's exact detect
        // slot off the editor DOM (the × click hands its chip element; chips / quotes / line breaks count one, a newline
        // between blocks). Callers without the element (撤回 / replace from a board) keep giving up rather than guess.
        span=chipDomSpan(chipEl)
        if(!span)return false
      }else{
        if(!chipsMovable(s))return false
        const start=o.offset-s.occurrences.filter(x=>x.offset<o.offset).reduce((n,x)=>n+x.length-1,0)
        span={start,end:start+1+(s.draft[o.offset+o.length]===' '?1:0)}
      }
      ctx.bail(ctx,'slash/input-consume-token',{guard:{kind:'span',span:{...span,draftRev:s.draftRev}}})
      return !input.state.getSnapshot().occurrences.some(x=>x.source===source)
    }
    // The composer lets a chip out only when it is idle and holds no quote (see above).
    function chipsQuoted(s){
      let rest=s.draft
      for(const x of [...s.occurrences].sort((a,b)=>b.offset-a.offset))rest=rest.slice(0,x.offset)+rest.slice(x.offset+x.length)
      return /(^|\n)>/.test(rest)
    }
    function chipsMovable(s){return s.phase==='plain'&&!chipsQuoted(s)}
    // Could one of our chips come out now? With a quote in the draft only when the chip can be found on the page.
    function composerFree(sid){
      try{
        const s=chipInputOf(sid).state.getSnapshot()
        return chipsMovable(s)||s.phase==='plain'&&!!document.querySelector('[data-composer-input] [data-composer-chip]')
      }catch{return false}
    }
    // ---- hover ×: every chip we put in the composer gets the host quote chip's own remove look (QuotePreview: a 16×16
    // button at the left edge whose 16px mark fades into the 12px close mark on hover, 120ms; touch keeps it shown)
    // without touching host code. One [data-composer-chip] is a ReferenceChip (marker/@ + label); the × is drawn out of
    // flow over that leading cell so a long, ellipsized label never squeezes it, and the click below asks the composer
    // to consume the chip's token — the same slash/input-consume-token every board's 撤回 / replacement uses, so
    // deleting by × is deleting by Backspace as far as the draft, lamp, undos and drafts behind it are concerned.
    const CHIP_X_SOURCES=/^clapperboard-(?:note|cut|ask|story|study):/
    const CHIP_X_W=16, CHIP_X_ICON_SIZE=12
    // #dsw-icon-close-outline-regular's two strokes (16 box, 1px stroke), at 12px inside the 16px slot.
    const CHIP_X_ICON="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23000' stroke-width='1.3333'%3E%3Cpath d='M2.5 2.5L13.5 13.5'/%3E%3Cpath d='M13.5 2.5L2.5 13.5'/%3E%3C/svg%3E"
    const isChipXSource=source=>CHIP_X_SOURCES.test(String(source||''))
    const chipXHit=(rect,x,y)=>x>=rect.left&&x<rect.left+CHIP_X_W&&y>=rect.top+rect.height/2-CHIP_X_W/2&&y<rect.top+rect.height/2+CHIP_X_W/2
    function chipCss(source,r){
      const pics=(r?.see||[]).slice(0,4).map(p=>new URL('api/clapperboard.'+p,document.baseURI).href)
      const sel='[data-composer-chip="'+source+'"]',lead=sel+'>span>[aria-hidden]'
      const x=sel+'>span{position:relative}'+sel+'>span::after{content:"";position:absolute;left:0;top:50%;width:'+CHIP_X_W+'px;height:'+CHIP_X_W+'px;transform:translateY(-50%);'+
        'background:var(--dsw-alias-state-business-primary);-webkit-mask:url("'+CHIP_X_ICON+'") center/'+CHIP_X_ICON_SIZE+'px '+CHIP_X_ICON_SIZE+'px no-repeat;'+
        'mask:url("'+CHIP_X_ICON+'") center/'+CHIP_X_ICON_SIZE+'px '+CHIP_X_ICON_SIZE+'px no-repeat;opacity:0;pointer-events:none;transition:opacity 120ms ease}'
      const dim=pics.length?'.25':'0'
      const hover='@media (hover:hover){'+sel+':hover>span::after{opacity:1}'+sel+':hover>span>[aria-hidden]{opacity:'+dim+';transition:opacity 120ms ease}}'+
        '@media (hover:none){'+sel+'>span::after{opacity:1}'+sel+'>span>[aria-hidden]{opacity:'+dim+'}}'
      if(!pics.length)return x+hover
      const layer=(p,i)=>'url("'+p+'") '+(pics.length<2?'center/cover':(i%2*16)+'px '+(pics.length<3?4.5:Math.floor(i/2)*9)+'px/16px 9px')+' no-repeat'
      return lead+'{font-size:0;color:transparent;flex:none;width:32px;height:18px;align-self:center;'+
        'border-radius:4px;margin-right:2px;background:'+pics.map(layer).join(',')+',var(--dsw-alias-bg-presentation-stage)}'+x+hover
    }
    // The × on one of our chips: only the 16×16 box at its leading cell (where the × is drawn) counts; pointerdown
    // is held off the editor so the caret/selection does not move, and the click rides dropChip with the chip element
    // (so it can find the span even when a host quote is in the draft). What follows is the composer's own change,
    // exactly what a Backspace removal leaves behind.
    function composerHands(sessionId){
      function targetOf(e){
        const t=e.target instanceof Element?e.target:null,chip=t?.closest?.('[data-composer-chip]')
        if(!chip)return null
        const source=chip.getAttribute('data-composer-chip')
        if(!isChipXSource(source))return null
        const inner=chip.firstElementChild
        return inner instanceof Element&&chipXHit(inner.getBoundingClientRect(),e.clientX,e.clientY)?{chip,source}:null
      }
      function down(e){if(targetOf(e)){e.preventDefault();e.stopPropagation()}}
      function click(e){const hit=targetOf(e);if(!hit)return;e.preventDefault();e.stopPropagation();try{dropChip(sessionId,hit.source,hit.chip)}catch(err){console.warn('[clapperboard] chip x',err)}}
      // 退格一下就删（见 chipBeforeCaret）：宿主照常吃掉条后面那个空格，这里紧跟着把条拿走——和点 × 同一条路。
      function key(e){
        const chip=chipBeforeCaret(e,document.getSelection())
        if(!chip||!chip.closest?.('[data-composer-input]'))return
        const source=chip.getAttribute('data-composer-chip')
        setTimeout(()=>{try{if(chip.isConnected)dropChip(sessionId,source,chip)}catch(err){console.warn('[clapperboard] chip backspace',err)}},0)
      }
      document.addEventListener('pointerdown',down,true)
      document.addEventListener('click',click,true)
      document.addEventListener('keydown',key,true)
      return ()=>{document.removeEventListener('pointerdown',down,true);document.removeEventListener('click',click,true);document.removeEventListener('keydown',key,true)}
    }
    // Where the box stands on the page, from anything inside it.
    function composerBox(from){
      let el=from,box=null
      while(el&&!(box=el.querySelector?.('[data-composer-input]')))el=el.parentElement
      return (box?.closest('form')||box?.parentElement||box)?.getBoundingClientRect()
    }
    const composerFirstChip=page=>page.querySelector('[data-composer-input] [data-composer-chip]')
    // The caret into his box; with `flash`, the send button blinks (never pressed for him): the last button of that block.
    function turnToComposer(sid,flash){
      if(flash)revealChat(sid)   // his column may be folded or a closed drawer
      composerFocus(sid)
      if(!flash)return
      // Only a hint: without the button in sight the caret is already where he types.
      try{
        const box=document.querySelector('.cb-page .cb-chat [data-composer-input]')
        let el=box
        for(let i=0;i<6&&el&&el.querySelectorAll('button').length<2;i++)el=el.parentElement
        const send=el&&[...el.querySelectorAll('button')].filter(b=>b.offsetWidth>0).pop()
        send?.animate?.([{boxShadow:'0 0 0 0 rgba(77,107,254,.9)'},{boxShadow:'0 0 0 9px rgba(77,107,254,0)'}],{duration:650,iterations:3,easing:'ease-out'})
      }catch{}
    }
    // The conversation down to its newest word: whichever of the host's layers scrolls.
    function turnChatBottom(){
      try{
        for(const el of document.querySelectorAll('.cb-page .cb-chat *')){
          if(el.scrollHeight>el.clientHeight+40&&/(auto|scroll)/.test(getComputedStyle(el).overflowY))el.scrollTo({top:el.scrollHeight,behavior:'smooth'})
        }
      }catch{}   // he can scroll
    }
    // ------------------------------------------------------------------ three columns: films | board | director
    // Two 8-wide edges. Past a column's least width by 48 it folds (dragging back brings it out again); dragging the films
    // edge past the board's least width folds the board and the films are the whole library. Double click: default width.
    // What is open and how wide lives here and in localStorage. While an edge moves only CSS variables on the shell change;
    // React hears about it only when something folds or unfolds.
    // The films column stands slim by default (a cover and its name under it, 新片 / 模型 / 怎么用 in words): the picture gets
    // the width. 我的片子 in the head opens it to a list with dates and folds it back to slim; only a drag puts it away.
    Object.assign(en,{'这部片没打开':'This film did not open','和导演说话，还有 {n} 条没发':'Talk to the director, {n} not sent yet','这个会话没有片子':'No film in this chat','打开看片板':'Open Clapperboard'})
    Object.assign(zh,{'这部片没打开':'这部片没打开','和导演说话，还有 {n} 条没发':'和导演说话，还有 {n} 条没发','这个会话没有片子':'这个会话没有片子','打开看片板':'打开看片板'})
    const SPLIT_KEY='cb-split-layout',SPLIT_GAP=8,RAIL_SLIM=100,RAIL_MIN=200,RAIL_WIDE=248,RAIL_DEF=RAIL_SLIM,RAIL_WALL=440,BOARD_MIN=480,BOARD_LEAST=BOARD_MIN+16,CHAT_MIN=320,SPLIT_SNAP=48,SPLIT_NARROW=768
    // Tight: beside the director's column at its least there is no room for the slim films column and a picture 596 wide.
    const PICTURE_FULL=596,SPLIT_COLUMNS=SPLIT_GAP*2+CHAT_MIN,SPLIT_TIGHT=RAIL_SLIM+SPLIT_COLUMNS+PICTURE_FULL+12
    // The board's least width is its stage's: 480 inside, so the picture's own narrow rules (the lamp's bubble, the head) start
    // below it; the board's padding (4 + 12 at most) comes on top.
    const lay={railOpen:true,railW:RAIL_DEF,chatOpen:true,chatW:0,boardOpen:true,back:0,keep:false,focus:false,pin:false,drawer:false,hostByUs:false,before:null,hold:0,asked:null}
    // 248 was the default before the slim column and was saved with any other change: it is not a width he chose.
    try{const v=JSON.parse(localStorage.getItem(SPLIT_KEY)||'{}');for(const k of ['railOpen','railW','chatOpen','chatW','boardOpen','back','keep'])if(k in v)lay[k]=v[k];if(!v.slim&&lay.railW===RAIL_WIDE)lay.railW=RAIL_DEF}catch{}   // unreadable: the default widths
    const saveLay=()=>{try{localStorage.setItem(SPLIT_KEY,JSON.stringify({slim:1,railOpen:lay.railOpen,railW:lay.railW,chatOpen:lay.chatOpen,chatW:lay.chatW,boardOpen:lay.boardOpen,back:lay.back,keep:lay.keep}))}catch{}}   // not stored: only the widths start over next time
    // A width of the films column: slim, or a list no narrower than its least.
    const railFit=(w,max=Infinity)=>w<RAIL_MIN||max<RAIL_MIN?RAIL_SLIM:Math.round(Math.min(w,max))
    // Narrowing: the films give way first (down to their least width, then they fold), then the director down to its least
    // width, then it becomes a drawer over the board. A films column he has just opened is not pushed away until the window
    // changes size again. Under 768 the board and the director take turns, as before.
    // In a tight window the slim column is away while the director's column stands, so the picture keeps its width; it is back
    // the moment the director's column goes or the window widens. 我的片子 brings it out there too, slim, and then it stays out
    // in tight windows until he puts it away (`keep`); meanwhile the director is a drawer, so it is not the picture that pays
    // for it. Where the director is a drawer over the board the films are away whether
    // it is open or closed: the picture has all the width there is, and opening and closing it moves nothing.
    // One box to type in, never two. While the director of a film without a cut has not heard a word, that is the start box in
    // the middle (34-start.js) and his column is away; from the first word on it is his, and the column is out. His column also
    // comes out when he asks for it (`asked`) or when something already waits in its box.
    function startsHere(film){
      const sid=film&&sidOf(film)
      if(!film||film.latest)return false
      if(!sid)return true
      return !film.work&&!film.director?.stopped&&composerSpoken(sid)!==true&&(lay.tabs||lay.asked!==film.id)&&!pendingCount(film.id)
    }
    function useStartsHere(film){
      const [,look]=React.useReducer(n=>n+1,0),sid=film&&!film.latest?sidOf(film):null
      useEffect(()=>{
        if(!sid)return
        const off=composerSpokenWatch(sid,look),quiet=onPending(look)
        return ()=>{off();quiet()}
      },[sid])
      return startsHere(film)
    }
    function arrange(avail,film,chatHere,first){
      const narrow=avail<SPLIT_NARROW,focus=!!film&&lay.focus,lib=!film||!lay.boardOpen,chatOn=!!film&&chatHere&&!focus&&lay.chatOpen&&!first
      const chatW=Math.round(lay.chatW>=CHAT_MIN?lay.chatW:limit(avail*.28,CHAT_MIN,420))
      if(narrow)return {avail,narrow,focus,lib,chatOn,rail:lib?avail:0,chat:0,drawer:false,wall:lib}
      if(lib){const chat=chatOn?chatW:0;return {avail,narrow,focus,lib,chatOn,rail:Math.max(RAIL_MIN,avail-SPLIT_GAP-chat),chat,drawer:false,wall:true}}
      let rail=!focus&&lay.railOpen?lay.railW:0,chat=chatOn?chatW:0
      const tight=chatHere&&!focus&&avail<SPLIT_TIGHT&&(chatOn||avail<SPLIT_COLUMNS+BOARD_LEAST),mine=lay.railOpen&&(lay.keep||lay.pin)
      let drawer=tight&&mine&&chatOn
      if(tight)rail=mine?RAIL_SLIM:0
      const s1=focus?0:SPLIT_GAP,free=()=>avail-s1-(drawer||focus||!chatHere?0:SPLIT_GAP)-rail-(drawer?0:chat)
      // The films column is there until he puts it away: 新片, 模型 and 怎么用 live there, and three first-time users could not
      // find 新片 behind the folded column's wordless switch. It gives way only when the board would go under its least width:
      // first down to slim, then altogether.
      const giveWay=()=>{if(rail>RAIL_SLIM)rail=railFit(rail-(BOARD_LEAST-free()));if(free()<BOARD_LEAST)rail=0}
      if(free()<BOARD_LEAST&&rail&&!lay.pin)giveWay()
      if(free()<BOARD_LEAST&&chat)chat=Math.max(CHAT_MIN,chat-(BOARD_LEAST-free()))
      if(free()<BOARD_LEAST&&chat)drawer=true
      if(free()<BOARD_LEAST&&rail)giveWay()
      return {avail,narrow,tight,focus,lib,chatOn,rail,chat:drawer?Math.min(chatW,400):chat,drawer,wall:rail>=RAIL_WALL,alone:!chatHere,first:!!first&&chatHere}
    }
    // 我的片子 pressed: slim to list and back; in a tight window, away to slim and back (a list has no room there, and the width
    // he gave it in a wide window is left as it is).
    function flipRail(E){
      if(E.tight){const on=!E.rail;lay.keep=lay.pin=on;if(on)lay.railOpen=true}
      else if(E.rail>RAIL_SLIM&&!E.lib){lay.railW=RAIL_SLIM;lay.pin=false}
      else{lay.railOpen=true;lay.pin=true;if(!(lay.railW>=RAIL_MIN&&lay.railW<4000))lay.railW=RAIL_WIDE}
    }
    // The films edge pulled to `raw`. E0 and `was` are the layout and what he had chosen when the pull began.
    function pullRail(raw,E0,maxRail,was,film){
      const r0=E0.rail
      // Widening, the films stop at the board's least width; only a pull well past it (three snaps on, and past
      // where the films would be a wall) folds the board into the whole library.
      if(raw<RAIL_SLIM-SPLIT_SNAP){
        // Away by his hand only if it was there: a touch on the edge of a column that had given way by itself puts nothing away.
        if(r0){lay.railOpen=lay.keep=false}else Object.assign(lay,was)
        lay.boardOpen=true;if(r0>=RAIL_SLIM&&!E0.lib&&!E0.tight)lay.railW=r0
      }
      else if(raw>Math.max(maxRail+SPLIT_SNAP*3,RAIL_WALL+SPLIT_SNAP)&&film){if(!E0.lib)lay.back=E0.tight?was.railW:railFit(r0||RAIL_DEF,maxRail);lay.railOpen=true;lay.boardOpen=false}
      // Between slim and a list there is nothing to read: half way across it snaps to the nearer one.
      else{
        lay.railOpen=true;lay.pin=true;lay.boardOpen=true
        if(E0.tight)lay.keep=true
        else lay.railW=raw<(RAIL_SLIM+RAIL_MIN)/2?RAIL_SLIM:railFit(Math.max(raw,RAIL_MIN),maxRail)
      }
    }
    // The director's edge pulled to `raw`. Folding it is not choosing a width: what he had chosen (or nothing) stays, or the
    // width of a wide window would come along into a tight one and take it from the picture.
    function pullChat(raw,maxChat,was){
      if(raw<CHAT_MIN-SPLIT_SNAP){lay.chatOpen=false;lay.asked=null;lay.chatW=was.chatW}
      else{lay.chatOpen=true;lay.chatW=Math.round(limit(raw,CHAT_MIN,Math.max(CHAT_MIN,maxChat)))}
    }
    // Columns of the wall: none narrower than 220.
    const railCols=E=>Math.max(2,Math.floor((E.rail-12-32+16)/(220+16)))
    const splitClass=(E,film)=>'cb-split-root'+(E.narrow?' cb-split-narrow':'')+(E.lib?' cb-split-lib':'')+(!film?' cb-split-none':'')+
      (E.focus?' cb-split-focus':'')+(!E.rail&&!E.lib?' cb-split-norail':'')+(!E.chatOn?' cb-split-nochat':'')+
      (E.drawer?' cb-split-drawer':'')+(E.drawer&&lay.drawer?' cb-split-open':'')+(E.wall?' cb-split-wall':'')+(E.rail===RAIL_SLIM&&!E.lib?' cb-split-slim':'')+(E.alone?' cb-split-alone':'')+(E.first?' cb-split-first':'')
    const splitVars=E=>({'--cb-rail-w':E.rail+'px','--cb-chat-w':E.chat+'px','--cb-rail-cols':railCols(E)})
    const glyph=(...paths)=>h('svg',{width:22,height:22,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.8,
      strokeLinecap:'round',strokeLinejoin:'round'},...paths)
    const railGlyph=()=>glyph(h('rect',{x:3.5,y:4.5,width:17,height:15,rx:3}),h('path',{d:'M9.5 4.5v15'}),
      h('path',{className:'cb-split-fill',d:'M3.5 7.5a3 3 0 0 1 3-3h3v15h-3a3 3 0 0 1-3-3z',fill:'currentColor',stroke:'none'}),
      h('path',{d:'M5.8 8.6h1.6M5.8 12h1.6M5.8 15.4h1.6',strokeWidth:1.6}))
    const chatGlyph=()=>glyph(h('rect',{x:3.5,y:4.5,width:17,height:15,rx:3}),h('path',{d:'M14.5 4.5v15'}))
    // The way to the director while his column is away: what he wrote and has not sent is in there, out of sight, so the button
    // says how many. The 现在 line says it in words, but the director's bar can lie over that line.
    function ChatSwitch({film,open}){
      const [,bump]=React.useReducer(n=>n+1,0)
      useEffect(()=>onPending(bump),[])
      const n=film?pendingCount(film):0
      return btn(group(chatGlyph(),n>0&&h('b',{className:'cb-split-owed','aria-hidden':true},n)),open,'cb-tool cb-split-chatbtn',
        n>0?tipOf(t('和导演说话，还有 {n} 条没发').replace('{n}',n),'left'):tip('和导演说话','left'))
    }
    const lastFilmKey=SPLIT_KEY+'.film'
    // A film that cannot be drawn takes only its own place: the films column stands, so he can open another, and 再试一次
    // asks for this one again from the start. Key it by the film. `turned` hears that what stands here was swapped.
    class FilmGuard extends React.Component{
      constructor(props){super(props);this.state={down:false}}
      static getDerivedStateFromError(){return {down:true}}
      componentDidCatch(e){console.error('[clapperboard] film',e);this.props.turned?.()}
      render(){
        const {children,home,turned}=this.props
        return !this.state.down?children:div('cb-room',div('cb-board',home&&div('cb-head',home),
          div('cb-nofilm',h('p',{role:'alert'},t('这部片没打开')),btn(t('再试一次'),()=>this.setState({down:false},turned),'cb-nofilm-act'))))
      }
    }
    function Shell({slot}){
      const films=useFilms(),root=useRef(),sig=useRef(''),[,paint]=React.useReducer(n=>n+1,0),[turns,turned]=React.useReducer(n=>n+1,0)
      const [width,setWidth]=useState(0),[pick,setPick]=useState(()=>{try{return localStorage.getItem(lastFilmKey)}catch{return null}})
      const live=(films||[]).filter(f=>f.state!=='archived')
      // A film nobody directs has no director column: the picture gets the width, and the head's end says how to choose one.
      const film=live.find(f=>f.id===pick)||live[0]||null,chatHere=!!(slot&&film&&sidOf(film))
      lay.tabs=width<SPLIT_NARROW   // for the words that say where the director's box is (34-start.js here)
      const first=useStartsHere(film),E=arrange(width,film,chatHere,first)
      sig.current=splitClass(E,film)
      useLayoutEffect(()=>{
        const el=root.current
        setWidth(el.clientWidth)
        // A new window size: what he opened by hand may be pushed aside again (not when the size changed because we just
        // gave the host its sidebar back, leaving focus).
        const ro=new ResizeObserver(()=>{if(performance.now()>lay.hold)lay.pin=false;setWidth(el.clientWidth)})
        ro.observe(el)
        // The host's own sidebar stays folded if this fails; its own button opens it.
        return ()=>{ro.disconnect();if(lay.focus){lay.focus=false;if(lay.hostByUs){lay.hostByUs=false;try{host.layout.toggleSidebar()}catch{}}}}
      },[])
      // Only the editor may discard its draft. Also lock the edge and the narrow switch:
      // folding the board into an inert library would hide the only way back.
      useLayoutEffect(()=>{
        const el=root.current,board=el.querySelector('.cb-board'),rail=el.querySelector('.cb-rail')
        if(!board)return
        function lock(on){
          if(rail.inert===on)return
          if(on)setPick(film.id) // Pin a fallback selection before a pending 新片 can reorder the list.
          el.querySelectorAll(':scope>.cb-rail,:scope>.cb-split-bar,.cb-split-railbtn').forEach(n=>{n.inert=on})
        }
        const sync=()=>lock(!!board.querySelector('.cb-local[data-cb-guard]'))
        const watch=new MutationObserver(sync)
        watch.observe(board,{subtree:true,childList:true,attributeFilter:['data-cb-guard']})
        sync()
        return ()=>{watch.disconnect();lock(false)}
      },[film?.id,turns])
      // Folding the board: the film stops where it is.
      const pause=()=>root.current?.querySelectorAll('.cb-board video').forEach(v=>v.pause())
      // While an edge moves: write the variables straight onto the shell; re-render only when the set of folds changes.
      function apply(){
        const el=root.current
        if(!el)return
        const next=arrange(el.clientWidth,film,chatHere,first)
        for(const [k,v] of Object.entries(splitVars(next)))el.style.setProperty(k,String(v))
        // The folds go on in the same frame as the widths: left to the redraw, one frame had the director gone, the films not
        // yet back and the picture too large. The redraw writes the same class again.
        const cls=splitClass(next,film)
        if(cls!==sig.current){if(next.lib)pause();el.className=cls+(el.classList.contains('cb-split-dragging')?' cb-split-dragging':'');paint()}
      }
      function commit(){saveLay();paint()}
      function open(f){
        if(root.current?.querySelector('.cb-rail')?.inert)return
        setPick(f?.id||null)
        try{f?localStorage.setItem(lastFilmKey,f.id):localStorage.removeItem(lastFilmKey)}catch{}   // opens on the first film next time
        if(f&&!lay.boardOpen){lay.boardOpen=true;lay.railW=railFit(lay.back||RAIL_DEF,RAIL_WIDE*2);saveLay()}
        paint()
      }
      function hostSide(close){
        // The host's own sidebar can only be toggled, not read: fold it only when it is open, unfold it only if we folded it.
        if(close){
          const page=root.current?.closest('.cb-page')
          if(page&&page.getBoundingClientRect().left>120){try{host.layout.toggleSidebar();lay.hostByUs=true}catch(e){console.warn('[clapperboard] sidebar',e)}}
        }else if(lay.hostByUs){lay.hostByUs=false;try{host.layout.toggleSidebar()}catch(e){console.warn('[clapperboard] sidebar',e)}}
      }
      // Leaving focus puts the columns back as they were before it: a films column that showed shows again, even where the
      // board would rather have it folded (he had it open).
      function leaveFocus(){
        lay.focus=false;hostSide(false)
        const was=lay.before||{}
        if('railOpen' in was){lay.railOpen=was.railOpen;lay.pin=was.pin;lay.hold=performance.now()+1500}
      }
      function toggleFocus(){
        if(lay.focus)leaveFocus()
        else{lay.before={railOpen:lay.railOpen,pin:!!E.rail&&!E.lib};lay.focus=true;hostSide(true)}
        lay.drawer=false
        paint()
      }
      function toggleRail(){
        if(lay.focus){leaveFocus();lay.railOpen=true;lay.pin=true}
        else if(E.narrow){if(E.lib){if(film)lay.boardOpen=true}else{pause();lay.back=lay.railW;lay.boardOpen=false}}
        else flipRail(E)
        commit()
      }
      function openChat(){
        if(lay.focus)leaveFocus()
        lay.asked=film?.id
        if(E.drawer&&lay.chatOpen)lay.drawer=!lay.drawer
        // Unfolded: a column where there is room, else an open drawer, by the layout it unfolds into (not the one before,
        // which had no director in it). A column stays a column; the window narrowing later turns it into a closed drawer.
        else{lay.chatOpen=true;lay.drawer=arrange(root.current?.clientWidth??width,film,chatHere).drawer}
        commit()
      }
      // 「开第一部片」 on the first screen: the films column (where 新片 is) comes out, whatever was folded.
      function showRail(){
        if(lay.focus)leaveFocus()
        if(E.narrow){if(!E.lib){pause();lay.back=lay.railW;lay.boardOpen=false}}
        else if(!E.lib){lay.railOpen=true;lay.pin=true;if(!(lay.railW>=RAIL_SLIM&&lay.railW<4000))lay.railW=RAIL_DEF}
        commit()
      }
      // The board asks for the director (a chip just went in): show it if it is folded or a closed drawer.
      function showChat(){if(lay.focus||!E.chatOn||E.drawer&&!lay.drawer)openChat()}
      function drag(which){
        return e=>{
          if(e.button!==0)return
          e.preventDefault()
          const el=root.current,bar=e.currentTarget,x0=e.clientX,E0=arrange(el.clientWidth,film,chatHere)
          const r0=E0.rail,c0=E0.chatOn&&!E0.drawer?E0.chat:0,s=SPLIT_GAP*(chatHere&&!E0.lib?2:1)
          const was={railOpen:lay.railOpen,pin:lay.pin,keep:lay.keep,railW:lay.railW,chatW:lay.chatW}
          try{bar.setPointerCapture(e.pointerId)}catch{}   // the pointer is gone already: the drag ends by itself
          bar.classList.add('on');el.classList.add('cb-split-dragging')
          function move(ev){
            const dx=ev.clientX-x0
            if(which===1){
              pullRail(r0+dx,E0,E0.avail-s-c0-BOARD_LEAST,was,film)
            }else{
              const raw=c0-dx,maxChat=E0.avail-s-(E0.lib?RAIL_MIN:(E0.rail||0)+BOARD_LEAST)
              pullChat(raw,maxChat,was)
            }
            apply()
          }
          function up(){
            bar.classList.remove('on');el.classList.remove('cb-split-dragging')
            bar.removeEventListener('pointermove',move);bar.removeEventListener('pointerup',up);bar.removeEventListener('pointercancel',up)
            commit()
          }
          bar.addEventListener('pointermove',move);bar.addEventListener('pointerup',up);bar.addEventListener('pointercancel',up)
        }
      }
      function reset(which){
        if(which===1){lay.railOpen=true;lay.boardOpen=true;lay.railW=RAIL_DEF;lay.keep=false}else{lay.chatOpen=true;lay.chatW=0}
        commit()
      }
      const edge=which=>h('div',{className:'cb-split-bar'+(which===2?' cb-split-chatbar':''),onPointerDown:drag(which),onDoubleClick:()=>reset(which),'aria-hidden':true})
      const bar={
        // The picture's own 放大 (70-viewer.js) is this: both columns away, and the same button brings them back.
        big:{on:!!E.focus,toggle:toggleFocus},
        rail:btn(railGlyph(),toggleRail,'cb-tool cb-split-railbtn',{...tip('我的片子','right'),'aria-expanded':!!(E.lib||(E.tight?E.rail:E.rail>RAIL_SLIM))}),
        chat:h(ChatSwitch,{film:film?.id,open:openChat})
      }
      // A press beside the open drawer puts it away: once the press is a click, not at its start, or the page would move back
      // under his finger and the button he is on would be gone when he lets go. Before the button's own work, which may open it.
      return h('div',{ref:root,className:sig.current,style:splitVars(E),onClickCapture:e=>{
        if(E.drawer&&lay.drawer&&!e.target.closest('.cb-chat,.cb-split-chatbtn')){lay.drawer=false;paint()}
      }},h(Rail,{films,film,open,lib:E.lib,slim:E.rail<=RAIL_SLIM&&!E.lib}),edge(1),
        film&&h(FilmGuard,{key:film.id,home:bar.rail,turned},h(Room,{key:film.id,film,slot,shell:{bar,gap:edge(2),showChat,narrow:E.narrow,first}})),
        h(FirstRun,{films,film,E,showRail}))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-split-root{--cb-split-line:color-mix(in oklab,var(--dsw-alias-label-primary) 40%,var(--dsw-alias-bg-base));
  display:flex;width:100%;height:100%;min-height:0;position:relative}
 .cb-split-root>.cb-room{flex:1 1 0;width:auto;position:relative}
 .cb-split-bar{flex:none;width:8px;min-width:8px;position:relative;cursor:col-resize;touch-action:none;z-index:6}
 .cb-split-bar::after{content:'';position:absolute;top:12px;bottom:12px;left:3px;width:2px;border-radius:1px;background:var(--cb-split-line);
  opacity:0;transition:opacity 140ms var(--curve)}
 .cb-split-bar:hover::after{opacity:1}
 .cb-split-bar.on::after{background:var(--ink);opacity:1}
 .cb-split-chatbar::before{content:'';position:absolute;top:0;bottom:0;left:3.5px;width:1px;background:var(--edge)}
 .cb-split-chatbar::after{top:0;bottom:0}
 .cb-split-nochat .cb-split-chatbar::before{display:none}
 .cb-split-first .cb-split-chatbar{display:none}
 :is(.cb-split-focus,.cb-split-narrow,.cb-split-none) .cb-split-bar,:is(.cb-split-drawer,.cb-split-lib) .cb-split-chatbar{display:none}
 .cb-split-dragging,.cb-split-dragging *{cursor:col-resize!important;user-select:none!important}
 .cb-split-dragging .cb-chat{pointer-events:none}
 .cb-split-root:not(.cb-split-narrow) .cb-board{padding:12px 8px 12px 4px}
 .cb-split-nochat:not(.cb-split-narrow) .cb-board{padding-right:4px}
 .cb-split-alone:not(.cb-split-narrow) .cb-board{padding-right:12px}
 :is(.cb-split-drawer,.cb-split-focus) .cb-board{padding-right:12px!important}
 .cb-split-focus .cb-board{padding-left:12px}
 .cb-split-root:not(.cb-split-narrow) .cb-chat{width:var(--cb-chat-w);border-left:0}
 .cb-split-nochat:not(.cb-split-narrow,.cb-split-drawer) .cb-chat{display:none}
 .cb-split-drawer .cb-chat{position:absolute;top:0;right:0;bottom:0;z-index:40;background:var(--paper);border-left:1px solid var(--edge);
  box-shadow:var(--shadow);transform:translateX(102%);transition:transform 240ms var(--curve)}
 .cb-split-open .cb-chat{transform:none}
 .cb-split-lib>.cb-room{flex:none}
 .cb-split-lib>.cb-room>:is(.cb-board,.cb-tabs){display:none}
 .cb-split-narrow:not(.cb-split-lib) .cb-rail,.cb-split-narrow.cb-split-lib>.cb-room{display:none}
 .cb-split-norail .cb-rail{display:none}
 .cb-rail[inert],.cb-split-railbtn[inert]{opacity:.4}
 .cb-view .cb-head>.cb-bind-btn.cb-bind-end{background-color:transparent;color:var(--sub);font-weight:500}
 .cb-view .cb-head>.cb-bind-btn.cb-bind-end:hover{background-color:var(--raise);color:var(--ink)}
 /* Choosing a director: a list under the button that opened it, dark like everything else on the board; the picture stays in sight. */
 .cb-split-root .cb-board>.cb-bind{--panel:light-dark(#26262B,#212125);--ink:#F2F2F0;--sub:#AEAEB4;--dim:#808087;--chip:light-dark(#323238,#2D2D32);
  inset:80px 20px auto auto;width:min(360px,calc(100% - 40px));max-height:min(60%,480px);padding:8px;display:flex;flex-direction:column;gap:4px;border-radius:16px;font-size:14px}
 .cb-split-root .cb-bind>*{flex:none}
 .cb-split-root .cb-bind>.cb-line{gap:8px;padding-left:12px;color:var(--sub)}
 .cb-split-root .cb-bind>.cb-line input{flex:1;min-width:0;padding:0;color:var(--ink);box-shadow:none;outline:none}
 .cb-split-root .cb-bind>button{min-height:44px;padding:0 12px;border-radius:8px;color:var(--ink)}
 .cb-split-root .cb-bind>button:not(:disabled):hover{background-color:var(--chip)}
 .cb-split-root .cb-bind>.cb-bind-new{background-color:var(--chip);font-weight:600;gap:8px}
 .cb-nofilm{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center}
 .cb-board>.cb-nofilm{flex:1;height:auto;min-height:0}
 .cb-nofilm p{margin:0;font-size:14px;line-height:20px;color:var(--sub)}
 .cb-nofilm .cb-nofilm-act{height:44px;padding:0 20px;border-radius:999px;background-color:var(--chip);color:var(--ink);font-size:14px;font-weight:600}
 .cb-split-railbtn .cb-split-fill{opacity:0;transition:opacity 140ms var(--curve)}
 .cb-split-railbtn[aria-expanded=true] .cb-split-fill{opacity:.45}
 .cb-split-chatbtn{display:none;position:relative}
 .cb-split-owed{position:absolute;right:0;top:0;min-width:18px;height:18px;padding:0 4px;border-radius:999px;background:var(--ink);color:var(--stage);
  font-size:13px;line-height:18px;font-weight:600;text-align:center;box-shadow:0 0 0 2px var(--stage)}
 .cb-split-nochat:not(.cb-split-narrow) .cb-split-chatbtn,.cb-split-drawer:not(.cb-split-open) .cb-split-chatbtn{display:inline-flex}
 .cb-head :is(.cb-split-railbtn,.cb-split-chatbtn){border-radius:50%;color:var(--sub)}
 .cb-head :is(.cb-split-railbtn,.cb-split-chatbtn):hover{color:var(--ink)}
}
/* The head in a narrow board column: the title never goes to nothing; under 640 the version keeps its cover and arrow; under
   520 the head closes up. */
.cb-view .cb-head>.cut{min-width:2.2em}
@container (width < 640px){.cb-view .cb-head .cb-version .cut{display:none}}
@container (width < 520px){
 .cb-split-root:not(.cb-split-narrow) .cb-view .cb-head{gap:8px;padding:0 6px 0 14px}
 .cb-split-root:not(.cb-split-narrow) .cb-view .cb-head .cb-version{gap:4px;padding:0 6px 0 4px}
}
`)
    // The director column's composer in our own look (task AK). Only the look changes: the host draws the composer and
    // keeps every function (attach, access mode, model, send and stop, / and @, our chips). Every rule hangs under our
    // own wrapper on the host's data-* / aria-* / data-slot hooks and the card's fixed child order, never on its hashed
    // class names, so a host that moves its markup falls back to its own look instead of breaking. The host's own
    // conversation pages never see these rules: they match only inside .cb-composer-skin, which only ChatBody renders.
    function ChatSkin({sessionId,hero,children}){
      const film=useFilms()?.find(f=>sidOf(f)===sessionId)
      // The placeholder is ours too, but only through CSS on our own wrapper (the host's placeholder slot is global).
      const ph=hero&&!film?.latest?t('跟导演说想拍什么'):t('跟导演说')
      return h('div',{className:'cb-composer-skin',style:{'--cb-ph':JSON.stringify(ph)}},children)
    }
    // ---- What he wrote is not in the box, or there is no box: said over the director's column, in plain words, with his words
    // still in it and the way on. Nothing shows while everything is where it should be. (31-composer-port.js keeps the words.)
    const helpWords={
      '上次没发的话没能放回输入框，还留在这里。':'What you had not sent could not go back into the box. It is still here.',
      '还是没放进去。点「复制」，再粘到输入框里。':'Still not in. Copy it, then paste it into the box.',
      '这里接不上输入框，你写的话还在。点「复制并打开会话」，粘到那边的输入框里发给导演。':'The box is not working here. Your words are safe. Copy them, open the chat, and paste them into the box there.',
      '这里接不上输入框，你写的话还在。先点「复制」，再从左边的列表打开这部片的会话，粘过去发给导演。':'The box is not working here. Your words are safe. Copy them, open this film’s chat from the list on the left, and paste them there.',
      '没复制成。请选中下面的话，自己复制一下。':'That did not copy. Select the words below and copy them yourself.',
      '这里接不上输入框。点「打开会话」，在那边和导演说。':'The box is not working here. Open the chat and talk to the director there.',
      '这里接不上输入框。在左边的列表里点开这部片的会话，在那边发给导演。':'The box is not working here. Open this film’s chat from the list on the left and send it there.',
      '这段话没能存下来，关掉页面就没了。请先发给导演。':'This could not be saved and will be gone when you close the page. Send it to the director first.',
      '没放进输入框的':'Not in the box','{n} 条意见':'{n} notes',
      '放回输入框':'Put it back','打开会话':'Open the chat','复制并打开会话':'Copy and open the chat','再存一次':'Save again','复制':'Copy','已复制':'Copied','不要了':'Discard','另有 {n} 条意见':'and {n} notes'}
    Object.assign(en,helpWords)
    Object.assign(zh,Object.fromEntries(Object.keys(helpWords).map(k=>[k,k])))
    async function copyWords(text){
      try{await navigator.clipboard.writeText(text);return true}catch{}   // a plain http page has no clipboard: the old way below
      const box=document.createElement('textarea')
      box.value=text;box.style.cssText='position:fixed;left:-999px;top:0'
      document.body.append(box);box.select()
      try{return document.execCommand('copy')}catch{return false}finally{box.remove()}
    }
    function ComposerHelp({sid}){
      const [,bump]=React.useReducer(n=>n+1,0),me=useRef(),film=roomsLive.get(sid)
      const [gone,lose]=useState(false),[busy,wait]=useState(false),[copied,mark]=useState(false),[tried,again]=useState(false)
      useEffect(()=>{
        composerReach()
        // DSH fills the column a moment after the session is held. Four looks two seconds apart without a box in it, or an
        // empty column, is not a slow start any more. Found again, it goes by itself.
        let misses=0,timer=0
        const look=()=>{
          const mine=me.current,all=mine?.parentElement?.querySelectorAll('button,textarea,[contenteditable],[data-composer-input]')
          const ok=composerThere(sid)&&(!all||[...all].some(el=>!mine.contains(el)))
          misses=ok?0:misses+1
          const lost=misses>=4
          if(lost!==boxGone.has(sid)){lost?boxGone.add(sid):boxGone.delete(sid);pendingWatch.forEach(f=>f())}
          lose(lost)
          if(!ok)timer=setTimeout(look,2000)
        }
        const arm=()=>{bump();clearTimeout(timer);timer=setTimeout(look,misses?0:2000)}
        asideWatch.add(arm);arm()
        const untie=composerWatch(sid,arm)
        return ()=>{clearTimeout(timer);asideWatch.delete(arm);boxGone.delete(sid);untie?.()}
      },[sid])
      const k=keepers.get(sid),{docs,words,notes}=keptOut(sid),state=gone?'missing':docs.length?'back':k?.unsaved?'unsaved':''
      useEffect(()=>{if(!state){again(false);mark(false)}},[state])
      const put=async()=>{
        if(busy)return
        wait(true)
        try{await restoreDraft(sid,film,true)}finally{wait(false);again(true);mark(false)}
      }
      const copy=async()=>{const ok=await copyWords(docs.map(d=>d.text).join('\n'));mark(ok||'no');return ok}
      const act=(label,run,main)=>h('button',{type:'button',className:'cb-stuck-act'+(main?' main':''),disabled:busy,onClick:run},t(label))
      return h('span',{ref:me,style:{display:'contents'}},state&&h('div',{className:'cb-stuck',role:'alert'},
        h('p',null,t(copied==='no'?'没复制成。请选中下面的话，自己复制一下。':state==='unsaved'?'这段话没能存下来，关掉页面就没了。请先发给导演。':
          state==='back'?(tried?'还是没放进去。点「复制」，再粘到输入框里。':'上次没发的话没能放回输入框，还留在这里。'):
          docs.length?(openChat?'这里接不上输入框，你写的话还在。点「复制并打开会话」，粘到那边的输入框里发给导演。':'这里接不上输入框，你写的话还在。先点「复制」，再从左边的列表打开这部片的会话，粘过去发给导演。'):
          openChat?'这里接不上输入框。点「打开会话」，在那边和导演说。':'这里接不上输入框。在左边的列表里点开这部片的会话，在那边发给导演。')),
        docs.length>0&&h('blockquote',null,words,notes>0&&h('span',null,(words?' · ':'')+t('另有 {n} 条意见').replace('{n}',notes))),
        div('cb-stuck-acts',
          state==='back'&&act('放回输入框',put,true),
          // The box over there is empty: his words go along on the clipboard. Not copied: he stays here, where they are.
          state==='missing'&&openChat&&(docs.length&&copied!=='no'?act('复制并打开会话',async()=>{if(await copy())openChat(sid)},true):act('打开会话',()=>openChat(sid),true)),
          state==='unsaved'&&act('再存一次',()=>{k.last='';keepDraft(sid,k.input)},true),
          docs.length>0&&(state==='back'||!openChat)&&act(copied===true?'已复制':'复制',copy),
          state==='back'&&act('不要了',()=>setAside(sid,null)))))
    }
    // Not under @scope: the column's inside is the host's, and the board's own rules stop at its edge.
    STYLES.push(`
 :where(.cb-page .cb-chat){position:relative}
 .cb-page .cb-stuck{position:absolute;z-index:30;top:12px;left:12px;right:12px;display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;
  background:var(--panel);color:var(--ink);box-shadow:var(--shadow);font-size:14px;line-height:20px}
 .cb-page .cb-stuck p{margin:0;font-weight:500}
 .cb-page .cb-stuck blockquote{margin:0;max-height:120px;overflow:auto;padding:8px 12px;border-radius:8px;background:var(--chip);white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
 .cb-page .cb-stuck blockquote span{color:var(--sub)}
 .cb-page .cb-stuck-acts{display:flex;flex-wrap:wrap;gap:4px}
 .cb-page .cb-stuck-act{all:unset;box-sizing:border-box;height:44px;padding:0 16px;border-radius:999px;font-size:14px;font-weight:500;color:var(--sub);cursor:pointer}
 .cb-page .cb-stuck-act.main{background:var(--chip);color:var(--ink);font-weight:600}
 .cb-page .cb-stuck-act:hover{color:var(--ink)}
 .cb-page .cb-stuck-act:focus-visible{outline:2px solid var(--focus,currentColor);outline-offset:-2px}
 .cb-page .cb-stuck-act:disabled{opacity:.5;cursor:default}
`)
    {
      const C='.cb-composer-skin [data-composer-card]'
      const R=C+'>[data-input-scroll]+div'
      const A=R+'>div:first-child>button[aria-haspopup="listbox"]:first-child'
      const S=R+'>div:last-child>button[aria-busy]:last-child'
      const X=R+'>div:last-child>button:not([aria-busy]):has(+button[aria-busy]:last-child)'
      const M=':is('+['permission','plan','model'].map(k=>R+' [data-slot="conversation.input.'+k+'"] button[aria-haspopup],'+
        R+' [data-slot="conversation.input.'+k+'"] button[aria-label]').join(',')+')'
      const ROOT='.cb-composer-skin :has(>[data-composer-card])'
      const PH=C+' [data-composer-input]:not([aria-disabled])+[data-composer-placeholder]:has(>[data-slot="conversation.input.placeholder"])'
      // A plain list, not :is(): each round control keeps its own specificity, so the send rules below still win.
      const round=(sfx='')=>[A,S,X].map(s=>s+sfx).join(',')
      STYLES.push(`
 .cb-composer-skin{display:contents}
 ${ROOT}{padding:0 10px 12px 12px}
 .cb-composer-skin [data-content-phase="active"] ${ROOT.slice(18)}>[data-composer-dock]{order:-1;padding:32px 0 8px;flex-wrap:nowrap}
 ${C}{max-width:none;padding-top:10px;gap:2px;border-radius:16px;
  background:light-dark(var(--dsw-alias-bg-module-platform),var(--dsw-alias-bg-layer-1));
  box-shadow:0 0 0 1px light-dark(var(--dsw-alias-border-l2),var(--dsw-alias-border-l3));font-size:14px;line-height:1.45;
  --dsh-composer-model-text-display:none;--dsh-composer-model-icon-display:block}
 .cb-composer-skin [data-content-phase="hero"] ${C.slice(18)}{max-width:352px}
 .cb-composer-skin [data-slot-factory="conversation.chat.user.content"] [data-message-bubble]{border-radius:16px;
  background:light-dark(var(--dsw-alias-bg-module-platform),var(--dsw-alias-bg-layer-1))}
 ${C}::before{content:'';position:absolute;inset:-1px;border-radius:16px;pointer-events:none;
  box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary);opacity:0;transition:opacity 140ms ease-out}
 ${C}:focus-within::before{opacity:1}
 ${C} [data-composer-input]{min-height:34px;padding:4px 8px 0 16px}
 ${C} [data-composer-placeholder]{inset:4px 8px auto 16px}
 ${PH}{font-size:0}
 ${PH}::before{content:var(--cb-ph);font-size:14px}
 @media (pointer:coarse){${C},${PH}::before{font-size:16px}}
 ${R}{padding:0 4px 4px;gap:4px}
 ${R}>div,${R}>div>div{gap:0}
 ${round()}{width:44px;height:44px;border-radius:50%;background:transparent;opacity:1;position:relative;isolation:isolate;
  color:var(--dsw-alias-label-secondary);transition:transform 90ms ease-out}
 ${round('::before')}{content:'';position:absolute;inset:6px;z-index:-1;border-radius:50%;background:var(--dsw-alias-interactive-bg-hover);
  opacity:0;transition:opacity 140ms ease-out}
 ${round(':active:not(:disabled)')}{transform:scale(.92)}
 ${X}{color:var(--dsw-alias-label-primary)}
 ${S}{color:var(--dsw-alias-label-caption)}
 ${S}::before{background:var(--dsw-alias-state-business-primary)}
 :is(${S}:not(:disabled),${S}[data-sending]){color:var(--dsw-alias-bg-base)}
 :is(${S}:not(:disabled),${S}[data-sending])::before{opacity:1}
 ${R} [data-slot="conversation.input.permission"] button>[aria-hidden]:first-child+span:not([aria-hidden]){display:none}
 ${M}{height:44px;background:transparent;position:relative;isolation:isolate}
 ${M}::before{content:'';position:absolute;inset:8px 0;z-index:-1;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover);
  opacity:0;transition:opacity 140ms ease-out}
 ${M}[aria-expanded="true"]::before{opacity:1}
 @media (hover:hover){
  :is(${A},${X},${M}):hover:not(:disabled)::before{opacity:1}
  ${S}:hover:not(:disabled)::before{opacity:.86}
 }
`)
    }
    // ------------------------------------------------------------------ the start box
    // One place to start a film that has no cut: a sentence, a picture, clips or a link, all into the same box. What he
    // put in decides what the one button does, and the button says so before he presses it. The three ways in are still
    // there under the box in words, for someone who has nothing to drop yet.
    const startWords={
      '想拍什么？':'What do you want to make?','没放进右边的框，话还在这里，请再按一次。':'It did not reach the box on the right. Your words are still here; press again.','说一句话，或者丢进图片、视频、链接':'Say it in a sentence, or drop in a picture, clips or a link',
      '想拍什么？说一句话，或者丢进图片、视频、链接':'What do you want to make? Say it in a sentence, or drop in a picture, clips or a link',
      '加图片或视频':'Add a picture or clips','发给导演':'Send to the director','片子做好会出现在这里':'The film will be here when it is ready','已放进右边的框，按蓝色箭头才会发出去':'It is in the box on the right. The blue arrow sends it','开始':'Start',
      '看它怎么拍的':'See how it was shot','挑着拼成一条':'Pick the best parts','用这张图做短片':'Make a film from this photo',
      '学一条视频的拍法':'Learn from a video','从几版里挑着拼':'Pick from several takes',
      '这里收 JPG、PNG、MP4 和 MOV。':'JPG, PNG, MP4 and MOV work here.','导演那边还有没发的话，先发掉再来。':'The director’s box still has unsent words. Send those first.',
      '这张图超过 24 MB，换一张小的。':'That picture is over 24 MB. Pick a smaller one.','这段视频超过 32 MB，先截短再放进来。':'That clip is over 32 MB. Trim it first.',
      '一次最多三段视频，留了最后三段。':'Three clips at most. The last three are here.','一次用一张图，留了最后一张。':'One picture at a time. The last one is here.',
      '图片和视频要分开做，这次留了视频。':'Pictures and clips are separate. The clips are here.','图片和视频要分开做，这次留了图片。':'Pictures and clips are separate. The picture is here.',
      '拿掉':'Take it out','导演还没连上，请稍后再试。':'The director is not connected yet. Try again in a moment.','这句会放进导演的输入框：':'For the director: ','接着挑':'Keep picking','接着做':'Keep going',
      '上次写的字都在，图片和文件要重新选。':'Your words are still here. Pick the pictures and files again.'
    }
    Object.assign(en,startWords)
    Object.assign(zh,Object.fromEntries(Object.keys(startWords).map(k=>[k,k])))
    // <pure:start>
    // Only these can be read shot by shot (host/tikhub.js). Any other address is part of what he is telling the director.
    const START_LINK=/https?:\/\/(?:[\w-]+\.)*(?:douyin\.com|iesdouyin\.com|xiaohongshu\.com|xhslink\.(?:com|cn))\/[^\s<>"'，。；、（）【】]+/i
    const START_MAX={photo:24*1024*1024,clip:32*1024*1024}
    function startType(f){
      const type=f.type||'',name=(f.name||'').toLowerCase()
      if(['video/mp4','video/quicktime'].includes(type)||!type&&/\.(mp4|mov)$/.test(name))return 'clip'
      if(['image/jpeg','image/png'].includes(type)||!type&&/\.(jpe?g|png)$/.test(name))return 'photo'
      return null
    }
    // What the button will do: two or three clips are takes of one thing, one clip or a link is something to learn from,
    // a picture is the start of a short, and words alone go to the director.
    function startKind(text,files){
      const kinds=files.map(startType)
      if(kinds.filter(k=>k==='clip').length>1)return 'try'
      if(kinds.includes('clip'))return 'study'
      if(kinds.includes('photo'))return 'studio'
      if(START_LINK.test(text))return 'study'
      return text.trim()?'talk':null
    }
    // His own words out of a text with a link in it: the link goes, and so does what the app wrote around it when he pasted
    // its share text (复制打开抖音…). Whatever is left stands in the study's box, where he can still change it.
    const START_SHARE=/(?:\d+(?:\.\d+)?\s+(?:\S+\s+)?)?(?:复制打开|长按复制|复制此|复制本条|复制后打开|\S*发布了一篇小红书笔记|【[^】]*小红书[^】]*】).*$/
    function startWordsOf(text){
      const link=START_LINK.exec(text)?.[0]
      if(!link)return text.trim()
      return text.split('\n').map(line=>line.replace(START_SHARE,'').replace(link,' ').replace(/[^\S\n]+/g,' ').trim()).filter(Boolean).join('\n')
    }
    // New files join the ones of their own kind (three clips at most, one picture); the other kind makes room.
    function startAdd(had,more){
      const kind=more.map(startType).find(Boolean)
      if(!kind)return had
      const same=more.filter(f=>startType(f)===kind)
      return kind==='photo'?same.slice(-1):[...had.filter(f=>startType(f)==='clip'),...same].slice(-3)
    }
    // What he just put in → what is in the box now, and the one thing to tell him about what did not go in.
    function startTake(had,more){
      const known=more.filter(startType),fits=known.filter(f=>!(f.size>START_MAX[startType(f)])),files=startAdd(had,fits)
      const big=known.find(f=>!fits.includes(f)),kind=startType(files[0]||{}),all=[...had,...fits]
      const note=!known.length?'这里收 JPG、PNG、MP4 和 MOV。':
        big?(startType(big)==='photo'?'这张图超过 24 MB，换一张小的。':'这段视频超过 32 MB，先截短再放进来。'):
        known.length<more.length?'这里收 JPG、PNG、MP4 和 MOV。':
        all.some(f=>startType(f)!==kind)?(kind==='clip'?'图片和视频要分开做，这次留了视频。':'图片和视频要分开做，这次留了图片。'):
        kind==='clip'&&all.length>3?'一次最多三段视频，留了最后三段。':kind==='photo'&&fits.length>1?'一次用一张图，留了最后一张。':''
      return {files,note}
    }
    // A file dragged over this part of the board belongs to it, from the moment it enters until it is let go or leaves.
    // All four events stop here: DSH counts enter against leave and drop on the document to show its own full-window
    // 「拖动到此处」, so keeping only the drop from it leaves that cover over everything. A file let go where nothing
    // takes it goes nowhere, not to the browser, which would open it over the page.
    function fileDrop(take,over){
      const mine=run=>e=>{if([...(e.dataTransfer?.types||[])].includes('Files')){e.stopPropagation();run(e)}}
      return {
        onDragEnter:mine(e=>{e.preventDefault();over?.(true)}),
        onDragOver:mine(e=>{e.preventDefault();over?.(true)}),
        onDragLeave:mine(e=>{if(!e.currentTarget.contains(e.relatedTarget))over?.(false)}),
        onDrop:mine(e=>{e.preventDefault();over?.(false);if(e.dataTransfer.files?.length)take?.([...e.dataTransfer.files])})
      }
    }
    // </pure:start>
    // Where the director's box is. Under 768 (32-split.js) the board and the director take turns behind two tabs, 板子 and 对话:
    // there is no right side there, so these are said by the tab's name.
    const besideTabs={'已放进右边的框，按蓝色箭头才会发出去':'已放进导演的框，按蓝色箭头才会发出去',
      '没放进右边的框，话还在这里，请再按一次。':'没放进导演的框，话还在这里，请再按一次。','你的话还在右边，登录后再发':'你的话还在「对话」里，登录后再发',
      '你的话还在右边。到 DSH「设置」的「模型」里填好密钥，再发一次':'你的话还在「对话」里。到 DSH「设置」的「模型」里填好密钥，再发一次',
      '登录好了，到右边把那句话再发一次':'登录好了，到「对话」里把那句话再发一次','导演这一轮没做完，原因在右边':'导演这一轮没做完，原因在「对话」里','你的话没丢，也在右边':'你的话没丢，也在「对话」里'}
    const besideWords={'已放进导演的框，按蓝色箭头才会发出去':"It is in the director's box. The blue arrow sends it",
      '没放进导演的框，话还在这里，请再按一次。':"It did not reach the director's box. Your words are still here; press again.",'你的话还在「对话」里，登录后再发':'Your words are in Chat. Sign in, then send again',
      '你的话还在「对话」里。到 DSH「设置」的「模型」里填好密钥，再发一次':'Your words are in Chat. Add a key under Models in DSH Settings, then send again',
      '登录好了，到「对话」里把那句话再发一次':'Signed in. Send your words again in Chat','导演这一轮没做完，原因在「对话」里':'The director did not finish. The reason is in Chat','你的话没丢，也在「对话」里':'Your words are there too'}
    Object.assign(en,besideWords)
    Object.assign(zh,Object.fromEntries(Object.keys(besideWords).map(k=>[k,k])))
    const here=s=>lay.tabs&&besideTabs[s]||s
    const START_DO={talk:'发给导演',study:'看它怎么拍的',try:'挑着拼成一条',studio:'用这张图做短片'}
    const START_WAYS={study:'学一条视频的拍法',try:'从几版里挑着拼',studio:'一张图做短片'}
    // ---- What he wrote on the board and nothing has used yet: this one place. Two kinds, both in this browser (localStorage,
    // text only; files stay in this page's memory), so looking at another film, DSH's own sidebar or a reload loses nothing.
    //   cb-start:<film>        the sentence in the start box. It goes when it went into the director's box, became a film's name
    //                          or a chip, or he deleted it himself; never because the start box went away.
    //   cb-form:<film>:<desk>  a half-filled form, by what it is about (a cut, a reference): a draft made on one version is
    //                          never put into another's. It goes when the film is made or he gives it up.
    const startKept=new Map(),startWatch=new Set(),startHanding=new Set(),startKey=film=>'cb-start:'+film
    // The films whose words the button has put into the director's box without DSH sending them: they wait there for the blue
    // arrow. While
    // that box cannot be read (it is being drawn again) nothing is claimed and nothing is forgotten.
    const startPut=new Set()
    function startWaits(film){
      if(!startPut.has(film)||!chipInputOf(sidOfFilm(film)))return false
      if(!pendingWords(film))startPut.delete(film)
      return startPut.has(film)
    }
    function startSaid(film){
      const mine=startKept.get(film)?.text
      if(mine)return mine
      try{return localStorage.getItem(startKey(film))||''}catch{return ''}
    }
    function startKeep(film,text,files){
      const had=startKept.get(film)
      if(text||files.length)startKept.set(film,{text,files,go:had?.go&&!files.length})
      else startKept.delete(film)
      // An empty box that was empty all along says nothing about what another window stored.
      if(text!==(had?.text||''))startStore(film,text)
    }
    function startStore(film,text){
      try{text.trim()?localStorage.setItem(startKey(film),text):localStorage.removeItem(startKey(film))}
      catch(e){console.warn('[clapperboard] start words not stored',e)}   // they stay in this page (startKept)
    }
    // These words have been used: gone from here and from the store, unless another window has put other words there since.
    function startDone(film,words=startSaid(film)){
      startKept.delete(film)
      try{if(localStorage.getItem(startKey(film))===words)localStorage.removeItem(startKey(film))}catch{}
      startWatch.forEach(f=>f(film))
    }
    // Another window used (or emptied) them. The same words leave this one too; other words here are stored again.
    function startStored(e){
      if(e?.newValue!=null||!String(e?.key||'').startsWith('cb-start:'))return
      const film=e.key.slice(9),mine=startKept.get(film)?.text
      if(!mine)return
      if(mine===e.oldValue)startDone(film,mine)
      else startStore(film,mine)
    }
    // Into the director's box, after what he has there. They are let go only once it took them. A window that did not write
    // them asks first: where he is writing, they go in there.
    async function startHand(film,sid,may){
      const words=startSaid(film).trim()
      if(!words||!sid||!may()||startHanding.has(film)||!keepers.get(sid)?.ready)return
      startHanding.add(film)
      try{
        if(!startKept.get(film)?.text&&peers){
          heldElsewhere.delete(startKey(film));peers.postMessage({words:film,tab:tabId})
          await new Promise(r=>setTimeout(r,200))
          if(heldElsewhere.has(startKey(film))||startSaid(film).trim()!==words||!may()||!keepers.get(sid)?.ready)return
        }
        const alone=composerEmpty(sid)
        if(composerFill(sid,{text:words,references:[]},true)!=='applied')return
        // His column comes out only if he pressed for it. A cut that arrives by itself keeps the picture as it is; the
        // unsent count on the button and under the picture say the words are there.
        const pressed=startKept.get(film)?.go
        // His press was on 发给导演. With something else of his in that box it is not ours to send.
        if(pressed&&!(alone&&composerSend(sid)))startPut.add(film)
        startDone(film);if(pressed)revealChat(sid)
      }finally{startHanding.delete(film)}
    }
    // `when`: the start box is not (or no longer) on this film's stage, so the words have nowhere else to be.
    function useStartHand(film,sid,when){
      const now=useRef();now.current=when
      useEffect(()=>{
        if(!sid)return
        let live=true
        const may=()=>live&&!!(now.current||startKept.get(film)?.go),go=()=>{startHand(film,sid,may)}
        const off=onPending(go),timer=setInterval(go,5000)
        go()
        return ()=>{live=false;off();clearInterval(timer)}
      },[film,sid,when])
    }
    // Where the start box is out of sight and its words are still waiting.
    function StartSaid({film}){
      const words=startSaid(film).trim()
      return words?h('p',{className:'cb-start-said'},span('',t('这句会放进导演的输入框：')),cut(words)):null
    }
    const formKey=(film,desk)=>'cb-form:'+film+':'+desk
    function formKept(film,desk){
      try{const x=JSON.parse(localStorage.getItem(formKey(film,desk))||'null');return x&&typeof x==='object'?x:null}catch{return null}
    }
    function formKeep(film,desk,value){
      try{value?localStorage.setItem(formKey(film,desk),JSON.stringify(value)):localStorage.removeItem(formKey(film,desk))}
      catch(e){console.warn('[clapperboard] form not stored',e)}
    }
    function StartFile({file,drop,off}){
      const [src,set]=useState('')
      useEffect(()=>{const s=URL.createObjectURL(file);set(s);return ()=>URL.revokeObjectURL(s)},[file])
      return div('cb-start-file',src&&(startType(file)==='clip'?h('video',{src,muted:true,playsInline:true,preload:'metadata'}):h('img',{src,alt:file.name})),
        tool('close','拿掉',drop,{disabled:off}))
    }
    // desk: one of the pages it opens is over it right now.
    function FilmStart({film,open,talk,desk}){
      const [text,write]=useState(()=>startSaid(film.id)),[files,hold]=useState(()=>startKept.get(film.id)?.files||[])
      const [over,lift]=useState(false),[busy,wait]=useState(false),[note,say]=useState(''),[error,fail]=useState()
      const picker=useRef(),words=useRef(),flight=useRef(false),kind=startKind(text,files)
      // The one box is in the director's column now (startsHere, 32-split.js): what was begun here goes there. A file stays,
      // with the box, for the page it opens.
      const hereNow=React.useContext(StartsHere),boxed=hereNow||files.length>0
      useStartHand(film.id,sidOf(film),!boxed&&!desk)
      useEffect(()=>startKeep(film.id,text,files),[text,files])
      useEffect(()=>{
        const gone=id=>{if(id===film.id){write('');hold([])}}
        startWatch.add(gone)
        return ()=>{startWatch.delete(gone)}
      },[film.id])
      const [,again]=React.useReducer(n=>n+1,0)
      useEffect(()=>onPending(again),[])
      const put=startWaits(film.id),half=!!formKept(film.id,'studio:new')
      // Clips he was picking from and has not used yet are on this computer, whatever happened to this page: the way to
      // them says so, with their pictures. Asked again each time he comes back from a desk; no answer, no claim.
      const [begun,found]=useState([])
      useEffect(()=>{
        if(desk)return
        let live=true
        ;(async()=>{
          while(tryJobs.has(film.id))await tryJobs.get(film.id)
          const {edit}=await request('try',{film:film.id})
          if(live)found((edit?.assets||[]).filter(Boolean))
        })().catch(()=>{})
        return ()=>{live=false}
      },[film.id,desk])
      // The caret is where the one box is.
      useEffect(()=>{if(hereNow)words.current?.focus({preventScroll:true})},[])
      function add(list){
        const more=[...list]
        if(!more.length||busy)return
        const next=startTake(files,more)
        fail();say(next.note);hold(next.files)
      }
      // Words go to the director by way of the director's own box, and this press sends them. If DSH does not, they wait there.
      async function tell(words){
        const sid=sidOf(film)
        if(sid){
          const input=chipInputOf(sid),now=input?.state.getSnapshot()
          if(!input||now.draft||now.occurrences.length){say(input?'导演那边还有没发的话，先发掉再来。':'导演还没连上，请稍后再试。');talk?.();return}
          // Unless the director's box took the words, they stay here (composerFill, 31-composer-port.js).
          const kept=startKept.get(film.id);if(kept)kept.go=false   // this press puts them in, nothing else does
          const took=composerFill(sid,{text:words,references:[]})
          if(took!=='applied'){say(took==='preserved'?'导演那边还有没发的话，先发掉再来。':'没放进右边的框，话还在这里，请再按一次。');talk?.();return}
          if(!composerSend(sid))startPut.add(film.id)
        }else{
          // Its box is not there yet: the words stay here, in sight, until it is and has taken them (useStartHand).
          await post('film.director',{film:film.id,expectedSession:null})
          startKept.set(film.id,{...startKept.get(film.id),text:words,go:true})
          await refreshList();emitThings({type:'peer',film:film.id})
          return talk?.()
        }
        startDone(film.id);talk?.()
      }
      async function go(){
        if(!kind||flight.current)return
        say('');fail()
        if(kind==='try')return open('try',{clips:files})
        if(kind==='studio')return open('studio',{photo:files[0],text:text.trim()})
        if(kind==='study')return open('study',files.length?{file:files[0],text:text.trim()}:{link:START_LINK.exec(text)[0],text:startWordsOf(text)})
        flight.current=true;wait(true)
        try{await tell(text.trim())}catch(e){fail(e);if(e?.code==='stale'){refreshList();emitThings({type:'peer',film:film.id})}}
        finally{flight.current=false;wait(false)}
      }
      // The whole stage takes a drop: letting go a little beside the box must not lose the file.
      return h('div',{className:'cb-launch',...fileDrop(add,lift)},
        div('cb-start-list',
        // The name is wherever the one box is, and in one place only: with his column out it is over the director's box.
        hereNow?h(Wordmark,{act:()=>words.current?.focus({preventScroll:true})}):h('h2',null,t(boxed?'想拍什么？':'片子做好会出现在这里')),
        !boxed&&h(VoidSay,{film}),boxed&&div('cb-start-box'+(over?' over':''),
          files.length>0&&div('cb-start-files',files.map((f,i)=>h(StartFile,{key:f.name+f.size+f.lastModified+i,file:f,off:busy,drop:()=>{say('');hold(files.filter(x=>x!==f))}}))),
          h('textarea',{ref:words,value:text,rows:3,disabled:busy,maxLength:4000,'aria-label':t('想拍什么？'),placeholder:t(hereNow?'想拍什么？说一句话，或者丢进图片、视频、链接':'说一句话，或者丢进图片、视频、链接'),
            onChange:e=>{write(e.target.value);say('')},
            onPaste:e=>{const got=[...(e.clipboardData?.files||[])];if(got.length){e.preventDefault();add(got)}},
            onKeyDown:e=>{
              e.stopPropagation()
              if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent?.isComposing&&e.keyCode!==229){e.preventDefault();if(!e.repeat)go()}
            }}),
          div('cb-line cb-start-foot',tool('add','加图片或视频',()=>picker.current.click(),{disabled:busy}),
            // In the empty line beside the button he has just pressed: nothing moves when it comes or goes.
            put?h('p',{role:'status',className:'cb-start-put'},span('',t(here('已放进右边的框，按蓝色箭头才会发出去'))),btn(t('去发送'),()=>turnToComposer(sidOf(film),true),'cb-void-fix')):span('cb-grow'),
            btn(t(busy?'连接中…':kind==='studio'&&half?'接着做':here(START_DO[kind]||'开始')),go,'cb-primary',{disabled:!kind||busy})),
          h('input',{ref:picker,type:'file',hidden:true,multiple:true,accept:'image/jpeg,image/png,video/mp4,video/quicktime,.mp4,.mov',
            onChange:e=>{add(e.target.files);e.target.value=''}})),
        note&&h('p',{role:'alert',className:'cb-local-warning'},t(here(note))),failure(error),
        // With a file or a link in the box there is one thing to press; the other ways keep their place and step out of sight.
        // Words alone leave them: they stay in the box over a reload, and this is the way back to clips he was picking from.
        div('cb-start-ways'+(kind&&kind!=='talk'?' off':''),['study','try','studio'].map(k=>{
          const on=k==='try'?begun.length>0:k==='studio'&&half
          return btn(on&&k==='studio'?group(span('cb-start-pic',icon('picture')),t('接着做')):on?group(...begun.map((a,i)=>h('video',{key:i,src:url('try.video',{film:film.id,asset:a.id}),muted:true,playsInline:true,preload:'metadata','aria-hidden':true})),t('接着挑')):t(START_WAYS[k]),
            ()=>open(k,{text:text.trim()}),'cb-start-way'+(on?' on':''),{key:k,disabled:busy})
        })),
        // Only the director needs models of its own: a picture, clips or a link are worked on right here without them.
        boxed&&h(VoidSay,{film,put,need:kind?kind==='talk':!!sidOf(film)})))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-launch{flex:1;container-type:size;min-height:0;display:flex;overflow:hidden auto;padding:16px 16px 24px}
 /* The director's column as an open drawer: this page keeps to the width that is left in sight, and moves there with it. */
 .cb-split-drawer .cb-launch{transition:padding-right 240ms var(--curve)}
 .cb-split-open .cb-launch{padding-right:calc(var(--cb-chat-w) + 4px)}
 /* All of it grows with the stage, from the size it has on a laptop (560 wide) to half as large again: --w is the box,
    --g how far it has grown, 0 to 1px. --h is about how tall it all is, and what is left of the height goes 42 above, 58
    below. It hangs from the top, not centred, so a picture put in the box pushes nothing above it. */
 .cb-start-list{--w:clamp(560px,min(42cqw,62cqh),840px);--g:calc((var(--w) - 560px)/280);--h:calc(200px + 60*var(--g));
  width:min(100%,var(--w));margin:max(0px,calc((100cqh - var(--h))*.42)) auto auto;display:grid;gap:calc(12px + 6*var(--g));min-width:0}
 .cb-start-list:has(>.cb-start-box){--h:calc(248px + 70*var(--g))}
 .cb-start-list:has(>.cb-mark-stage){--h:calc(300px + 110*var(--g))}
 /* The acts are drawn for one size of the name, so it is zoomed whole. */
 .cb-start-list>.cb-mark-stage{--cb-mark-ink:var(--ink);--cb-mark-sub:var(--sub);--cb-mark-lamp:#F6BD4C;margin-bottom:8px;zoom:calc(1 + .5*tan(atan2(var(--g),1px)))}
 /* The stage centres what is in its buttons, which folds a picture without a width of its own to nothing. */
 .cb-view .cb-start-list .cb-mark-btn,.cb-view .cb-start-list .cb-mark-btn:hover{height:48px;padding:0;border-radius:4px;background:none;justify-items:stretch;justify-content:stretch}
 @container (height < 380px){.cb-start-list>.cb-mark-stage{display:none}}
 .cb-start-list h2{margin:0 0 4px;font-size:calc(22px + 6*var(--g));line-height:calc(28px + 8*var(--g));font-weight:600;text-align:center}
 .cb-start-box{display:flex;flex-direction:column;min-width:0;padding:calc(12px + 4*var(--g));border-radius:calc(16px + 4*var(--g));background:var(--raise);box-shadow:inset 0 0 0 1px var(--hair);
  transition:box-shadow 140ms var(--curve)}
 .cb-start-box:focus-within{box-shadow:inset 0 0 0 1px var(--sub)}
 .cb-start-box.over{box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-view .cb-start-box textarea{display:block;width:100%;min-height:calc(80px + 40*var(--g));padding:4px;border:0;outline:0;resize:none;background:none;box-shadow:none;
  color:var(--ink);font:400 calc(16px + 3*var(--g))/calc(26px + 4*var(--g)) system-ui;field-sizing:content;max-height:calc(240px + 80*var(--g))}
 .cb-start-box textarea::placeholder{color:var(--dim)}
 .cb-start-foot{gap:8px}
 .cb-view .cb-start-foot .cb-tool{border-radius:50%;corner-shape:round;color:var(--sub);margin-left:-4px}
 .cb-start-files{display:flex;gap:8px;padding:0 0 8px}
 .cb-start-file{position:relative;flex:none;height:88px;border-radius:8px;overflow:hidden;background:var(--well)}
 .cb-start-file :is(img,video){display:block;height:100%;width:auto;min-width:64px;max-width:160px;object-fit:cover}
 .cb-view .cb-start-file .cb-tool{position:absolute;right:0;top:0;width:44px;height:44px;padding:0;background:none}
 .cb-view .cb-start-file .cb-tool svg{width:24px;height:24px;padding:5px;border-radius:50%;background:rgba(10,10,12,.72);color:var(--white)}
 .cb-start-ways{display:flex;justify-content:center;flex-wrap:wrap;gap:4px}
 .cb-start-ways.off{visibility:hidden}
 .cb-view .cb-start-ways .cb-start-way{height:44px;padding:0 calc(12px + 4*var(--g));border-radius:999px;font-size:calc(14px + 2*var(--g));font-weight:500;color:var(--sub)}
 .cb-view .cb-start-ways .cb-start-way.on{display:inline-flex;align-items:center;gap:4px;background-color:var(--raise);color:var(--ink)}
 .cb-start-way.on video{width:28px;height:21px;border-radius:4px;object-fit:cover;background:var(--well);pointer-events:none}
 .cb-start-way.on video:last-of-type,.cb-start-pic{margin-right:4px}
 .cb-start-pic{display:grid;place-items:center;width:28px;height:21px;border-radius:4px;background:var(--well);color:var(--sub);pointer-events:none}
 .cb-start-pic svg{width:14px;height:14px}
 .cb-start-put{flex:1;min-width:0;margin:0;display:flex;align-items:center;gap:0 4px;font-size:14px;line-height:20px;color:var(--ink)}
 .cb-view .cb-start-ways .cb-start-way:not(:disabled):hover{background-color:var(--raise);color:var(--ink)}
 .cb-start-list>.cb-local-warning{margin:0;text-align:center}
 .cb-start-said{display:flex;gap:4px;min-width:0;margin:0;padding:8px 12px;font-size:14px;line-height:20px;color:var(--sub)}
 .cb-start-said>span:first-child{flex:none}
 .cb-start-said>.cut{color:var(--ink)}
 .cb-void .cb-launch .cb-void-say{position:static;translate:none;width:100%;margin-top:4px}
}
`)
    // ------------------------------------------------------------------ story (故事卡)
    // Before the first cut the director can lay the story out as a row of cards, a line and a sketch each. He drags them
    // into his order, throws one out, or asks for one more beat between two; each change rides in the composer as one
    // chip ending in clapperboard-story:<id>. Once there is a film the same row waits behind 故事 in the head.
    const storySrc=(film,rev,key)=>url('story.media',{film,rev,key})
    const storyIcon=()=>h('svg',{width:19,height:19,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.8,
      strokeLinecap:'round',strokeLinejoin:'round'},h('path',{d:'M8 3h12v14H8zM4 7v14h12'}))
    const beatIcon=()=>h('svg',{width:22,height:22,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.8,
      strokeLinecap:'round'},h('path',{d:'M9 6v12M15 6v12'}))
    let beatSeq=0
    // The row as the page holds it: cards by key, and the beats he added between them.
    function storyItems(story){
      const keys=new Set(story.cards.map(c=>c.key)),ch=story.changes
      if(!ch||ch.rev!==story.rev)return story.cards.map(c=>({key:c.key}))
      const out=[],beats=after=>(ch.gaps||[]).forEach(g=>{if((g.after??null)===after)out.push({beat:++beatSeq})})
      beats(null)
      for(const k of ch.order||[])if(keys.has(k)){out.push({key:k});beats(k)}
      return out
    }
    // Never two beats in a row.
    const storyTidy=items=>items.filter((x,i)=>!(x.beat&&items[i-1]?.beat))
    function storyBody(items){
      const order=[],gaps=[]
      let last=null
      for(const x of items)if(x.beat)gaps.push({after:last});else{order.push(x.key);last=x.key}
      return {order,gaps}
    }
    const storySame=(a,b)=>a.length===b.length&&a.every((x,i)=>x.beat?!!b[i].beat:x.key===b[i].key)
    // What the director reads: the cards by the place he gave them, what went, where a beat goes.
    function storyRef(film,story,items,id){
      const n=new Map(story.cards.map((c,i)=>[c.key,i+1])),line=new Map(story.cards.map(c=>[c.key,c.line]))
      const {order,gaps}=storyBody(items),kept=new Set(order)
      const gone=story.cards.filter(c=>!kept.has(c.key))
      const moved=order.some((k,i)=>k!==story.cards.filter(c=>kept.has(c.key))[i]?.key)
      const said=[moved&&'换了顺序',gone.length&&(gone.length>1?'删了 '+gone.length+' 张':'删了一张'),gaps.length&&(gaps.length>1?'加了 '+gaps.length+' 拍':'加了一拍')].filter(Boolean)
      const snip=k=>n.get(k)+'「'+one(line.get(k)).slice(0,14)+'」'
      const seq=items.map(x=>x.beat?'（加一拍）':snip(x.key)).join(' → ')
      return {kind:'story',film,id,rev:story.rev,words:said.join('，')||'就这样',
        order:'现在的顺序：'+seq+(gone.length?'；删了：'+gone.map(c=>snip(c.key)).join('、'):''),
        see:order.filter(k=>story.cards.find(c=>c.key===k)?.hasImage).slice(0,4).map(k=>rel('story.media',{film,rev:story.rev,key:k}))}
    }
    function storyBlock(r){
      return '故事卡（第 '+r.rev+' 排）：'+(r.words||'就这样')+(r.order?'\n'+one(r.order):'')+'\nclapperboard-story:'+r.id
    }
    const storyReduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
    // How the cards stand. `big` (a board with the width for it): one line or two, whichever gives the larger card that is
    // still wholly in sight; `tall(w,lines)` is how high that many lines stand with cards w wide. Two lines have to be worth
    // it. Cards that would come out under 160 that way, and a narrow board, keep to the plain rule: as many to a line as fit
    // at 120 or more, the lines balanced, the rest by scrolling.
    // <pure:story-grid>
    function storyGrid({n,width,height,gap,big,tall}){
      const fit=cols=>Math.floor((width-(cols-1)*gap)/cols)
      let pick=null
      for(let lines=1;big&&lines<=Math.min(2,n);lines++){
        const cols=Math.ceil(n/lines)
        let w=Math.min(320,fit(cols)),over=1
        for(let i=0;i<8&&w>=160;i++){
          over=tall(w,lines)+(lines-1)*gap-height
          if(over<=0)break
          w-=Math.ceil(over/lines)
        }
        if(over<=0&&w>=160&&(!pick||w>pick.w*1.1))pick={cols,w,gap}
      }
      if(pick)return pick
      const most=Math.max(1,Math.floor((width+gap)/(120+gap))),cols=Math.ceil(n/Math.ceil(n/most))
      return {cols,w:Math.min(240,fit(cols)),gap}
    }
    // </pure:story-grid>
    // A row is drawn by its own board: a new rev is a new board (the parents key it so), its drag, chip and 撤回 with it.
    // Its chip is found in the composer by the film (story:<film>), so there is only ever one, whatever the board remembers.
    function StoryBoard({id,sid,story,talk,over,close,saved}){
      const base=story.cards.map(c=>({key:c.key}))
      const [items,setItems]=useState(()=>storyItems(story))
      const [offer,setOffer]=useState(null),[busy,setBusy]=useState(false),[error,fail]=useState()
      const [drag,setDrag]=useState(null),[grid,setGrid]=useState({cols:1,w:240})
      const scroller=useRef(),row=useRef(),frame=useRef(),ghost=useRef(),g=useRef(null),rects=useRef(new Map()),unhook=useRef()
      // A board that goes (a new row, another film) lets go of a card in flight.
      useEffect(()=>()=>unhook.current?.(),[])
      const byKey=new Map(story.cards.map(c=>[c.key,c]))
      const skey='story:'+id
      // Sent with a message: the row is the director's to answer (Host refuses story.arrange / story.clear with 409 until he
      // lays out a new row or delivers, and then GET story stops saying sent). It shows as it went: no 全撤 or 留下, no
      // dragging, deleting or adding a beat. went: the change Host turned away as sent, until the next poll says so too.
      const [went,setWent]=useState(null)
      // A revision identifies the director's cards, not the owner's arrangement. A fresh GET may
      // already say null again (delivery between polls), or name another tab's draft on the same row.
      const previous=useRef(story)
      useLayoutEffect(()=>{
        if(busy||previous.current===story)return
        previous.current=story
        const next=storyItems(story),changed=!storySame(items,next)
        if(changed)setItems(next)
        if(changed||story.changes?.state==='sent'||offer?.after!==story.changes?.id){
          unhook.current?.();setOffer(null)
        }
        setWent(null)
      },[story,busy])
      // This row's chip in the composer, if there is one.
      const mine=()=>{const c=chipAt(sid,skey);return c&&c.r?.rev===story.rev?c:null}
      const joined=mine()?.r.id,current=joined||offer?.after||story.changes?.id
      const at=useThingLive(sid,{key:skey,source:current?'clapperboard-story:'+current:''})
      const delivered=story.changes?.state==='sent'||went!=null&&went===story.changes?.id||!!current&&at==='sent'
      const queued=!delivered&&at==='queued'&&!!current
      const sent=queued||delivered
      const [seen,setSeen]=useState(null)
      const telling=queued||!sent&&at==='unsent'&&joined&&joined!==seen
      const shown=drag?drag.items:items
      useLayoutEffect(()=>{
        const el=scroller.current
        if(!el)return
        const fit=()=>{
          // Room at each side for the + after the last card of a line, all 44 of it. The height is the board's own, less the
          // line above and the padding (12 under the board, 36 in the scroller): 设定 opening over its foot leaves the cards
          // the size they are.
          const gap=el.clientWidth<610?16:24,r=row.current,was=r.style.gridTemplateColumns
          // Whatever order he puts them in, two lines are never taller than the two tallest cards.
          const tall=(w,lines)=>{
            r.style.gridTemplateColumns='repeat('+Math.ceil(r.children.length/lines)+','+w+'px)'
            return [...r.children].map(c=>c.classList.contains('cb-story-beat')?120:c.classList.contains('bare')?Math.max(120,c.querySelector('p').offsetHeight+24):c.offsetHeight)
              .sort((a,b)=>b-a).slice(0,lines).reduce((a,b)=>a+b,0)
          }
          const next=storyGrid({n:Math.max(1,shown.length),width:el.clientWidth-44-gap,height:frame.current.clientHeight-el.offsetTop-48,gap,big:gap===24,tall})
          r.style.gridTemplateColumns=was
          setGrid(x=>x.cols===next.cols&&x.w===next.w&&x.gap===gap?x:next)
        }
        fit()
        const watch=new ResizeObserver(fit)
        watch.observe(el)
        return ()=>watch.disconnect()
      },[shown.length])
      // Neighbours make way in 140 ms; positions are taken inside the row, so scrolling never animates.
      // The first drawing, before the cards know their size, is not a place to move from.
      useLayoutEffect(()=>{
        if(!grid.gap)return
        const next=new Map()
        row.current?.querySelectorAll(':scope>[data-k]').forEach(el=>{
          const k=el.dataset.k,x=el.offsetLeft,y=el.offsetTop,old=rects.current.get(k)
          next.set(k,{x,y})
          if(old&&(old.x!==x||old.y!==y)&&!storyReduced())
            el.animate([{transform:'translate('+(old.x-x)+'px,'+(old.y-y)+'px)'},{transform:'none'}],{duration:140,easing:'cubic-bezier(.22,1,.36,1)'})
        })
        rects.current=next
      })
      // Kept at the host, then its chip takes the old one's place; the parent hears the row it now holds.
      async function arrange(next,join=true){
        let made
        await swapChip(sid,skey,async()=>{
          made=await post('story.arrange',{film:id,rev:story.rev,...storyBody(next)})
          return join?{r:storyRef(id,story,next,made.id),label:t('故事')}:null
        },fail)
        saved?.({rev:story.rev,...storyBody(next),id:made.id,state:'draft'})
        refreshList()
        return made.id
      }
      async function wipe(){
        await swapChip(sid,skey,async()=>{await post('story.clear',{film:id});return null})
        saved?.(null)
      }
      async function run(fn){
        if(busy)return
        setBusy(true);fail()
        try{await fn()}catch(e){if(e.code==='already_sent')await turnedAway();else fail(e)}finally{setBusy(false)}
      }
      // Host says the row went out already (409): the cards go back to the order that went and the board shows it as sent,
      // no error.
      async function turnedAway(){
        setOffer(null)
        const now=await request('story',{film:id}).catch(()=>null),ch=now?.rev===story.rev&&now.changes?.state==='sent'?now.changes:null
        if(ch){setItems(storyItems({...story,changes:ch}));setWent(ch.id)}
      }
      // Every change is kept at once and the chip follows it; 撤回 puts the row back as it was.
      const change=next=>run(async()=>{
        const prev=items,had=!!mine()
        next=storyTidy(next)
        setItems(next)
        try{
          const after=await arrange(next)
          setOffer({key:Date.now(),items:prev,had,after})
        }catch(e){setItems(prev);throw e}
      })
      const takeBack=o=>{setOffer(null);run(async()=>{
        if(!o.had&&storySame(o.items,base))await wipe()
        else await arrange(o.items,o.had)
        setItems(o.items)
      })}
      const clear=()=>run(async()=>{
        const prev=items,had=!!mine()
        await wipe()
        setItems(base);refreshList()
        setOffer({key:Date.now(),items:prev,had})
      })
      // 留下 works unchanged too: his yes to the row as it is.
      const keep=()=>run(async()=>{
        if(!mine())await arrange(items)
        talk?.()
      })
      // Dragging: our own pointer events (the pictures' native drag is off). The card lifts at 1.05 and -4°, follows the
      // pointer, its place stays as a blue dashed slot, and it lands where it is let go. Near the top or bottom of the
      // board the row scrolls under it.
      function down(e,key){
        if(e.button!==0||busy||sent||e.target.closest('button'))return
        const el=e.currentTarget,s=scroller.current,f=frame.current.getBoundingClientRect(),r=el.getBoundingClientRect()
        const from=items.findIndex(x=>x.key===key),top=s.getBoundingClientRect().top-s.scrollTop
        const cells=[...row.current.querySelectorAll(':scope>[data-k]')].map(n=>({x:n.offsetLeft+n.offsetWidth/2,y:n.offsetTop+n.offsetHeight/2}))
        g.current={key,from,dest:from,x:e.clientX,y:e.clientY,px:e.clientX,py:e.clientY,moved:false,cells,top,
          rowLeft:row.current.getBoundingClientRect().left,box:{left:r.left-f.left,top:r.top-f.top,width:r.width,height:r.height}}
        const move=ev=>{
          const d=g.current
          if(!d)return
          d.px=ev.clientX;d.py=ev.clientY
          if(!d.moved&&Math.hypot(ev.clientX-d.x,ev.clientY-d.y)<4)return
          if(!d.moved){d.moved=true;setDrag({key,box:d.box,items});roll()}
          place()
        }
        const up=()=>{
          removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',cancel)
          const d=g.current
          g.current=null
          if(!d?.moved)return
          setDrag(null)
          const next=[...items];next.splice(d.dest,0,...next.splice(d.from,1))
          if(d.dest!==d.from)change(next)
        }
        const cancel=()=>{
          removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',cancel)
          g.current=null;unhook.current=null;setDrag(null)
        }
        unhook.current=cancel
        addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',cancel)
      }
      function place(){
        const d=g.current,s=scroller.current
        if(!d||!s)return
        if(ghost.current)ghost.current.style.translate=(d.px-d.x)+'px '+(d.py-d.y)+'px'
        const rowTop=row.current.getBoundingClientRect().top,x=d.px-row.current.getBoundingClientRect().left,y=d.py-rowTop
        const dest=d.cells.reduce((a,c,i)=>Math.hypot(c.x-x,c.y-y)<Math.hypot(d.cells[a].x-x,d.cells[a].y-y)?i:a,0)
        if(dest!==d.dest){
          d.dest=dest
          const next=[...items];next.splice(dest,0,...next.splice(d.from,1))
          setDrag(v=>v&&{...v,items:next})
        }
      }
      function roll(){
        const d=g.current,s=scroller.current
        if(!d||!s)return
        const r=s.getBoundingClientRect(),edge=56
        const v=d.py<r.top+edge?-(r.top+edge-d.py)/4:d.py>r.bottom-edge?(d.py-(r.bottom-edge))/4:0
        if(v){s.scrollTop+=v;place()}
        requestAnimationFrame(roll)
      }
      const real=items.filter(x=>!x.beat).length
      const keyOf=x=>x.beat?'b'+x.beat:x.key
      function face(x,live){
        live=live&&!sent
        if(x.beat)return group(span('cb-story-beaticon',beatIcon()),
          live&&tool('trash','删除',()=>change(items.filter(y=>y!==x)),{className:'cb-tool cb-story-del',disabled:busy}))
        const c=byKey.get(x.key)
        return group(c.hasImage&&div('cb-story-pic',h('img',{src:storySrc(id,story.rev,c.key),alt:'',draggable:false,
            onError:e=>{e.currentTarget.style.visibility='hidden'}})),
          h('p',null,c.line),
          live&&real>1&&tool('trash','删除',()=>change(items.filter(y=>y!==x)),{className:'cb-tool cb-story-del',disabled:busy}))
      }
      const cards=shown.map((x,i)=>{
        const next=shown[i+1],lifted=drag&&!x.beat&&x.key===drag.key
        return h('div',{key:keyOf(x),'data-k':keyOf(x),className:'cb-story-card'+(x.beat?' cb-story-beat':byKey.get(x.key).hasImage?'':' bare')+(lifted?' cb-story-slot':''),
            role:x.beat?'img':undefined,'aria-label':x.beat?t('停顿'):undefined,
            onPointerDown:x.beat?undefined:e=>down(e,x.key),onDragStart:e=>e.preventDefault()},
          face(x,!drag),
          !drag&&!sent&&!x.beat&&next&&!next.beat&&tool('add','加一拍',()=>change([...items.slice(0,i+1),{beat:++beatSeq},...items.slice(i+1)]),
            {className:'cb-tool cb-story-add',disabled:busy}))
      })
      const dragged=drag&&items.find(x=>x.key===drag.key)
      const dirty=!storySame(items,base)
      return h('section',{ref:frame,className:'cb-story'+(over?' over':'')+(sent?' sent':'')},
        div('cb-story-row',
          div('cb-story-say',telling?h(SaidLive,{key:joined||at,at,stay:queued,gone:()=>setSeen(joined)}):
            !!words(story.say)&&group(h(LampIcon,{lit:false}),span('cb-story-words',words(story.say)))),
          offer&&!sent&&h(Undo,{key:offer.key,act:()=>takeBack(offer),gone:()=>setOffer(x=>x===offer?null:x)}),
          dirty&&!offer&&!sent&&btn(t('全撤'),clear,'cb-story-reset',{disabled:busy}),
          !sent&&btn(group(icon('check'),t(mine()?'已加入':'加入')),keep,'cb-story-keep'+(mine()?' cb-story-kept':' cb-primary'),{disabled:busy,'aria-pressed':!!mine(),title:t(mine()?'已经在要发的话里，点一下去看':'加入要发的话')}),
          close&&tool('close','关闭',close,{className:'cb-tool cb-story-x'})),
        h('div',{ref:scroller,className:'cb-story-scroll'},
          h('div',{ref:row,className:'cb-story-cards',style:{gridTemplateColumns:'repeat('+grid.cols+','+grid.w+'px)',gap:(grid.gap||24)+'px','--gap':(grid.gap||24)+'px'}},...cards)),
        dragged&&h('div',{ref:ghost,className:'cb-story-card cb-story-ghost',style:{left:drag.box.left+'px',top:drag.box.top+'px',width:drag.box.width+'px',height:drag.box.height+'px'}},
          face(dragged,false)),
        error&&h(Notice,{err:error,onClose:fail}))
    }
    // A new film: the empty stage, or the director's row of cards where the stage will be.
    function StoryVoid({film,home,talk,end,desk,setDesk}){
      const id=film.id,sid=sidOf(film)
      const [poll,tick]=React.useReducer(n=>n+1,0)
      useEffect(()=>{
        const timer=setInterval(()=>{if(!document.hidden)tick()},6000)
        return ()=>clearInterval(timer)
      },[])
      const {data:story,reload,reloadSame}=useLoad('story',{film:id})
      useEffect(()=>{if(poll)reloadSame()},[poll])
      useStoryRow(sid,id,story)
      // Keyed by the row: the director's next row (cards gone, keys changed) is drawn by a board of its own, never through the
      // last row's order.
      const board=story?.cards?.length?h(StoryBoard,{key:id+'/'+story.rev,id,sid,story,talk,saved:()=>reload()}):null
      return h(Void,{film,home,talk,end,desk,setDesk,board,more:h(CastEntry,{id,poll,sid,still:true})})
    }
    // A superseded arrangement is not sendable. Don't join the replacement on another tab's behalf.
    function useStoryRow(sid,id,story){
      useLayoutEffect(()=>{
        const c=story?.rev!=null&&chipAt(sid,'story:'+id)
        if(c&&c.r?.rev!=null&&(c.r.rev!==story.rev||c.r.id!==story.changes?.id||story.changes?.state==='sent'))
          try{takeChip(sid,'story:'+id)}catch{}
      },[sid,id,story])
    }
    // With a film: 故事 by the title opens the same row over the picture and the strip; 看片 goes back.
    // Closing only folds it: the row the board last kept opens again, not the one of the last poll.
    // Esc closes it from anywhere on the board: after the press that opened it the focus is still on 故事 in the head.
    function StoryEsc({from,close}){
      const root=useRef()
      root.current=from.current?.closest('.cb-view')
      useEsc(root,close)
      return null
    }
    function StoryEntry({id,sid,talk}){
      const {data:story,reload,reloadSame}=useLoad('story',{film:id})
      const [open,setOpen]=useState(false),me=useRef(),last=useRef(null)
      // 故事 is a thing he opened: nothing else speaks over it (21-say.js).
      useEffect(()=>{setAsking('story',!!open);return ()=>setAsking('story',false)},[open])
      useFilmPoll(reloadSame)
      // Opening the story stops every picture on the board: the director's and his cut over it (which then says so, 72-play.js).
      useEffect(()=>{if(open)(me.current?.closest('.cb-board')||me.current?.closest('.cb-view'))?.querySelectorAll('video').forEach(v=>v.pause())},[open])
      useStoryRow(sid,id,story)
      if(!story?.cards?.length)return null
      // Until a poll brings what the board kept (or once a new row comes), the board's own last word counts.
      if(last.current?.from!==story)last.current=null
      const held=last.current?.held||story
      return group(btn(group(storyIcon(),span('cb-story-word',t(open?'看片':'故事'))),()=>setOpen(!open),'cb-story-entry'+(open?' cb-on':''),
        {ref:me,'aria-pressed':open,'aria-label':t(open?'看片':'故事'),'data-tip':t(open?'回去看片子':'故事：这部片讲什么')}),
        open&&h(StoryEsc,{from:me,close:()=>setOpen(false)}),
        open&&h(StoryBoard,{key:story.rev,id,sid,story:held,talk,over:true,close:()=>setOpen(false),
          saved:changes=>{last.current={from:story,held:{...story,changes}};reload()}}))
    }
    STYLES.push(`
.cb-void:has(>.cb-story)>.cb-screen{display:none}
.cb-void .cb-tools{flex-wrap:wrap}
.cb-void>.cb-desk>.cb-tools{padding:0}
.cb-story{grid-row:2;position:relative;display:flex;flex-direction:column;min-height:0;padding:0 16px 12px}
.cb-view:has(.cb-cards-panel) .cb-story{padding-bottom:calc(var(--cb-cards-h,0px) + 12px)}
.cb-story.over{position:absolute;inset:0;z-index:6;background:var(--stage);border-radius:0 0 16px 16px;animation:cb-arrive 240ms var(--curve)}
.cb-view:has(.cb-story.over) .cb-cards-panel{bottom:0!important;z-index:7}
/* 故事 is over the picture and its tools; what waits for him is still counted on the lamp above it */
.cb-view:has(.cb-story.over) .cb-turn-row{visibility:hidden}
/* the strip under the story is not in play: its +, handles and piles do not show through */
.cb-view:has(.cb-story.over) .cb-desk :is(.cb-cut-ui,.cb-cut-slot){visibility:hidden}
.cb-story-row{display:flex;align-items:center;gap:8px;min-height:56px;flex:none}
.cb-story-say{flex:1;display:flex;align-items:center;gap:10px;min-width:0;margin-right:auto;font-size:16px;line-height:24px;font-weight:500;color:var(--ink)}
.cb-story-say .cb-bulb{flex:none;width:30px;height:32px;color:var(--sub)}
.cb-story-words{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cb-view .cb-story-reset{flex:none;white-space:nowrap;height:44px;border:4px solid transparent;background-clip:padding-box;border-radius:999px;padding:0 12px;background-color:var(--raise);color:var(--ink);font-size:14px}
.cb-view .cb-story-keep{flex:none;white-space:nowrap;gap:6px;font-size:14px}
.cb-story-keep svg{width:16px;height:16px}
.cb-view .cb-story-x{border-radius:50%;color:var(--sub);margin-right:-8px}
.cb-view .cb-story-keep.cb-story-kept{height:44px;padding:0 16px;border-radius:999px;background:var(--raise);color:var(--ink);font-weight:500}
.cb-story-scroll{flex:1;min-height:0;overflow:auto;scrollbar-width:none;display:grid;align-content:safe center;padding:12px 0 24px}
.cb-story-cards{position:relative;display:grid;justify-content:center;align-items:start}
.cb-story-card{position:relative;border-radius:12px;background:var(--raise);color:var(--ink);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;
 transition:background-color 140ms var(--curve)}
.cb-story-card:hover{background-color:var(--raise-2)}
.cb-story-card:active{cursor:grabbing}
.cb-story.sent .cb-story-card,.cb-story.sent .cb-story-card:active{cursor:default}
.cb-story.sent .cb-story-card:hover{background-color:var(--raise)}
.cb-story-pic{margin:4px 4px 0;aspect-ratio:1.08;border-radius:8px;overflow:hidden;background:var(--well)}
/* no sketch: the line is the card */
.cb-story-card.bare{display:grid;align-content:center;align-self:stretch;min-height:120px}
.cb-story-pic img{display:block;width:100%;height:100%;object-fit:cover;pointer-events:none}
.cb-story-card p{margin:12px;font-size:16px;line-height:1.5;text-wrap:balance;overflow-wrap:anywhere}
.cb-view .cb-story-del{position:absolute;top:0;right:0;width:44px;height:44px;padding:0;color:var(--ink);background:none}
.cb-story-del svg,.cb-story-add svg{box-sizing:border-box;width:28px;height:28px;padding:5px;border-radius:8px;background:rgba(22,22,24,.86);color:var(--ink)}
.cb-view .cb-story-del:not(:disabled):hover{background:none}
.cb-story-del:hover svg,.cb-story-add:hover svg{background:var(--ink);color:var(--stage)}
/* 删除 and 加一拍 come with the pointer (or the keyboard): at rest the row is the story */
@media(hover:hover){.cb-story-card:not(:hover,:focus-within)>:is(.cb-story-del,.cb-story-add){opacity:0}}
.cb-view .cb-story-add{position:absolute;z-index:1;top:calc(50% - 22px);right:calc(-22px - var(--gap,24px) / 2);width:44px;height:44px;padding:0;background:none}
.cb-story-add svg{border-radius:50%;background:var(--raise-2);box-shadow:0 0 0 2px var(--stage)}
.cb-story-beat{display:grid;place-items:center;align-self:stretch;min-height:120px;cursor:default;
 background:repeating-linear-gradient(-45deg,var(--raise),var(--raise) 6px,var(--raise-2) 6px,var(--raise-2) 8px)}
.cb-story-beat:hover{background:repeating-linear-gradient(-45deg,var(--raise),var(--raise) 6px,var(--raise-2) 6px,var(--raise-2) 8px)}
.cb-story-beaticon{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--stage);color:var(--sub)}
.cb-story-slot,.cb-story-slot:hover{background:var(--tint);outline:2px dashed var(--blue);outline-offset:-2px}
.cb-story-slot>*{visibility:hidden}
.cb-story-ghost{position:absolute;z-index:10;margin:0;pointer-events:none;cursor:grabbing;background:var(--raise-2);
 box-shadow:0 12px 26px rgba(0,0,0,.6);transform:rotate(-4deg) scale(1.05);transition:none}
.cb-view .cb-story-entry{flex:none;gap:7px;height:44px;border:4px solid transparent;background-clip:padding-box;border-radius:999px;padding:0 12px 0 9px;
 background-color:var(--raise);color:var(--ink);font-size:14px}
.cb-story-entry svg{color:var(--sub)}
.cb-view .cb-story-entry.cb-on svg{color:var(--blue)}
@container (width < 610px){.cb-story-card p{margin:8px;font-size:14px}.cb-story{padding:0 8px 8px}}
/* On a board under 720 the entry keeps only its icon (44 to hit; the word stays its name). */
@container (width < 720px){.cb-view .cb-story-entry{width:44px;padding:0;gap:0;justify-content:center}.cb-view .cb-story-word{display:none}}
`)
    // <pure:strip>
    // A cell is its shot's picture, whole, at the strip's height and as wide as that makes it, never under 44 (enough to see
    // and to press). What a shot lasts is said in seconds under the strip, not by its cell.
    const stripGap=3,stripLeast=44
    const stripWidths=(list,ar,tall)=>list.map(()=>Math.max(stripLeast,tall*ar))
    const stripFull=widths=>widths.reduce((a,w)=>a+w,stripGap*(widths.length-1))
    // How tall the strip would be for its cells to end where it ends (the stylesheet keeps it between its least and its
    // most). It follows the director's shots and the board's width only: his own cutting never changes it.
    function stripTall(list,W,ar){
      if(!list?.length||!(W>0)||!(ar>0))return null
      return Math.max(1,Math.floor((W-stripGap*(list.length-1))/list.length/ar))
    }
    // How far the strip is scrolled. Cells that leave room stand in the middle, under the picture and over play: less than
    // nothing, so whatever is placed by this number (the words, a drop from the shelf) is placed right either way. While he
    // has hold of the end of a shot the strip stays put, or the end would slide away from under his hand.
    const stripStand=(full,W,off,held)=>held&&off<0?off:full>W+1||held?Math.min(Math.max(off,0),Math.max(0,full-W)):-Math.round(Math.max(0,W-full)/2)
    // </pure:strip>
    // A shot he circled something in carries the same red ring as the bar under the picture, and nothing else.
    // The filmstrip is the timeline: a cell per shot, each the shot's whole picture, and one playhead. Press to go there,
    // hold and drag to scrub, move across without pressing to skim (the position stays; leaving puts it back). Where the
    // cells do not fit, the strip follows the playhead. The words under it end with the shot's seconds.
    // His hands on it (43-drag.js): press a cell and pull smoothly to scrub (the same playhead path as the grip on top of
    // it, the overview and the strip's own body); shake it quickly or hold it still to lift it to a new place. The
    // picked cell's handles, beats, the mark for other takes (48-takes.js). With the keyboard: Enter picks the shot.
    function Strip({film,v,shots,captionOf,current,marks,ideas,lit,frame,size,seek,glance,disabled,picked,stamp,pins,pick,cut}){
      const view=useRef(),reel=useRef(),tag=useRef(),off=useRef(0),held=useRef(false),slot=useRef(),pressed=useRef({})
      const [W,setW]=useState(0),[H,setH]=useState(0),[skim,setSkim]=useState(null),[pull,setPull]=useState(null)
      const fit=()=>{const el=view.current;setW(el.clientWidth);setH(el.getBoundingClientRect().height)}
      useLayoutEffect(()=>{
        const el=view.current
        // Told from a ResizeObserver React redraws after the paint, and one frame has the picture too large over a strip of the
        // old height. Told inside a `change` event it redraws before it.
        el.addEventListener('change',fit)
        const seen=new ResizeObserver(()=>el.dispatchEvent(new Event('change')))
        seen.observe(el)
        return ()=>{seen.disconnect();el.removeEventListener('change',fit)}
      },[])
      // The cells and the overview's segments depend on the shots and the width only. A drag update (state further down)
      // reads them again as they are, instead of laying the strip out and building its overview for every pointer move.
      const ar=v.size?.[0]>0&&v.size[1]>0?v.size[0]/v.size[1]:16/9,base=cut?.shots?.length?cut.shots:shots
      const tall=React.useMemo(()=>stripTall(base,W,ar),[base,W,ar])
      // The cells are as wide as the strip's own height makes their pictures: measured again before the paint whenever the
      // height asked for changes, so a new width never stands with the old height (the line above would come up for a frame).
      useLayoutEffect(fit,[tall,W])
      // The thin line of the whole film stands over the strip when the director's own shots do not fit: a cut of his that
      // grows past the strip scrolls, but brings nothing up that would press on the picture.
      const line=React.useMemo(()=>base.length>1&&W>0&&stripFull(stripWidths(base,ar,H))>W+1,[base,W,H,ar])
      const GAP=stripGap,layout=React.useMemo(()=>{
        const list=shots.length?shots:[{id:'',start:0,end:v.frames}]
        const raw=shots.length?stripWidths(list,ar,H):[W]
        let x=0
        // The shot whose end he has hold of is as long as his hand makes it; let go, it is its picture again.
        const cells=list.map((s,i)=>{const c={s,x,w:pull&&pull.key===s.id?Math.max(16,(s.end-s.start)*pull.ppf):Math.max(1,raw[i])};x+=c.w+GAP;return c}),full=Math.max(0,x-GAP)
        let segs=null
        if(line){
          const from=list[0].start,T=Math.max(1,list.at(-1).end-from),room=Math.max(1,W-(list.length-1))
          segs=list.map((s,i)=>({s,x:(s.start-from)/T*room+i,w:Math.max(1,(s.end-s.start)/T*room)}))
        }
        return {list,many:full>W+1,cells,full,segs}
      },[shots,v.frames,W,H,ar,line,pull])
      const {list,many,cells,full,segs}=layout
      const ideaSet=new Set(ideas)
      const cellOf=f=>cells.find(c=>c.s.start<=f&&c.s.end>f)||cells[f<list[0].start?0:cells.length-1]
      const xOf=f=>{const c=cellOf(f);return c.x+limit((f-c.s.start)/Math.max(1,c.s.end-c.s.start),0,1)*c.w}
      const dg=useCutDrag({cut,cells,W,many,GAP,view,off,full,picked,seek,held,setPull})
      const takeMark=useTakeMark({cut,current,picked,seek,pick,disabled})
      const framePx=px=>{
        const c=cells.find(c=>px<c.x+c.w+GAP/2)||cells.at(-1),n=c.s.end-c.s.start
        return c.s.start+limit(Math.floor((px-c.x)/c.w*n),0,Math.max(0,n-1))
      }
      const frameAt=clientX=>framePx(clientX-reel.current.getBoundingClientRect().left)
      if(pull||!many)off.current=stripStand(full,W,off.current,!!pull)
      else if(dg.d)off.current=stripStand(full,W,dg.d.off)
      else{
        const px=xOf(frame)
        if(px<off.current+W*.15||px>off.current+W*.85)off.current=px-W*.45
        off.current=stripStand(full,W,off.current)
      }
      cutNow.strip={view,cells,off:off.current,slot,GAP}
      // The whole film in one thin line above the strip: a segment per shot, a frame round the part the strip
      // shows, his rings and the lamp's dots on its top edge. Pressing it goes there.
      let over=null
      if(line){
        const ovX=f=>{const g=segs.find(g=>g.s.start<=f&&g.s.end>f)||segs[f<list[0].start?0:segs.length-1];return g.x+limit((f-g.s.start)/Math.max(1,g.s.end-g.s.start),0,1)*g.w}
        const ovFrame=px=>{const g=segs.find(g=>px<g.x+g.w+.5)||segs.at(-1),n=g.s.end-g.s.start;return g.s.start+limit(Math.floor((px-g.x)/g.w*n),0,Math.max(0,n-1))}
        const jump=e=>{if(!disabled)seek(ovFrame(e.clientX-e.currentTarget.getBoundingClientRect().left))}
        const lo=ovX(framePx(off.current)),hi=ovX(framePx(Math.min(full,off.current+W)-1))
        over=h('div',{className:'cb-over','aria-hidden':true,onPointerDown:e=>{if(e.button)return;e.currentTarget.setPointerCapture(e.pointerId);jump(e)},
            onPointerMove:e=>{if(e.buttons&1)jump(e)}},
          segs.map(g=>h('i',{key:g.s.id,className:'cb-seg',style:{left:g.x+'px',width:g.w+'px',backgroundImage:'url("'+thumb(film,v.label,g.s.id)+'")'}})),
          h('i',{className:'cb-win',style:{left:lo-3+'px',width:Math.max(6,hi-lo+6)+'px'}}),
          marks.map(m=>h('i',{key:'r'+m.key,className:'cb-oring',style:{left:ovX(m.frame)+'px'}})),
          segs.filter(g=>ideaSet.has(g.s.id)).map(g=>h('i',{key:'d'+g.s.id,className:'cb-odot',style:{left:g.x+g.w/2+'px'}})))
      }
      const show=f=>{setSkim(f);glance(f)}
      // The preview ends when the pointer is no longer on the strip: a move over anything else on the page, or leaving the
      // window. Not `pointerleave` on the strip itself: a redraw of the cells under a still pointer can make Chrome send
      // one before the next move, and treating it as leaving put the playhead back in the picture for a frame mid-skim
      // and on the press. What is cleared is the strip's skim and the picture's glance (the cut's when his cut is up).
      const skimNow=useRef(skim),glanceNow=useRef(glance)
      skimNow.current=skim;glanceNow.current=glance
      useEffect(()=>{
        const out=e=>{
          if(skimNow.current==null||view.current?.contains(e.target))return
          setSkim(null);glanceNow.current(null)
        }
        const gone=e=>{if(e.relatedTarget||skimNow.current==null)return;setSkim(null);glanceNow.current(null)}
        window.addEventListener('pointermove',out,true)
        window.addEventListener('pointerout',gone,true)
        return ()=>{window.removeEventListener('pointermove',out,true);window.removeEventListener('pointerout',gone,true)}
      },[])
      // Beside the cells there is no film: nothing to press or to skim, though a scrub may run out there. The grip on the
      // playhead reaches a little past the first and the last cell, and is his to take there too.
      const past=e=>{const x=e.clientX-reel.current.getBoundingClientRect().left;return (x<-GAP||x>full+GAP)&&!e.target.closest('.cb-cut-grip')}
      function down(e){
        if(e.button||disabled||e.target.closest('.cb-tick,.cb-cut-ui'))return
        if(past(e))return
        e.currentTarget.setPointerCapture(e.pointerId)
        const f=frameAt(e.clientX);pressed.current={x:e.clientX,s:cellOf(f).s};setSkim(null);seek(f)
        if(!e.target.closest('.cb-cut-grip')&&dg.down(e,f))return
        held.current=true
      }
      function move(e){
        if(disabled||e.target.closest('.cb-tick,.cb-cut-ui'))return
        const how=dg.move(e)
        if(how==='lift'){held.current=false;return}
        if(how==='scrub')held.current=true
        else if(how)return
        if(!held.current&&past(e)){if(skim!=null){setSkim(null);glance(null)}return}
        const f=frameAt(e.clientX)
        if(held.current){if(f!==frame)seek(f)}
        else if(f!==skim)show(f)
      }
      const named=skim!=null?cellOf(skim):cellOf(frame),words=dg.tag||shots.length&&(captionOf?.(named.s)??named.s.caption)
      const secs=!dg.tag&&!!shots.length&&cutSecs(named.s.end-named.s.start,v.fps)
      useLayoutEffect(()=>{
        const el=tag.current
        if(el)el.style.left=limit(named.x+named.w/2-off.current,el.offsetWidth/2,W-el.offsetWidth/2)+'px'
      })
      return div('cb-strip'+(many||full-off.current>W+1?' many':''),over,
        h('div',{ref:view,className:'cb-film'+(disabled?' off':''),role:'slider',tabIndex:0,style:tall?{'--cell-tall':tall+'px'}:undefined,
          onKeyDown:e=>{if(e.key==='Enter'&&e.target===e.currentTarget&&!disabled&&current?.id){e.preventDefault();e.stopPropagation();pick?.(null,true)}},'aria-label':t('进度'),'aria-valuemin':0,'aria-valuemax':v.frames-1,
          'aria-valuenow':frame,'aria-valuetext':time(frame/v.fps),onPointerDown:down,onPointerMove:move,
          onPointerUp:e=>{const was=dg.up(e),{x,s}=pressed.current;if(held.current||was==='click')pick?.(null,false,was!=='scrub'&&Math.abs(e.clientX-x)<=5?s.clip?s.clip.shot:s.id:null);held.current=false},
          onPointerCancel:()=>{dg.cancel();held.current=false},onLostPointerCapture:()=>{dg.cancel();held.current=false}},
          h('div',{ref:reel,className:'cb-reel',style:{width:full+'px',transform:off.current?'translateX('+(-off.current)+'px)':undefined}},
            cells.map((c,i)=>h('div',{key:c.s.id||'all','data-i':i,className:'cb-cell'+(c.s.id&&c.s.id===current?.id?' cur':'')+
              (skim!=null&&named===c?' hov':'')+(c.s.id&&c.s.id===lit?' lit':'')+(c.s.id&&c.s.id===picked?' pick':'')+
              (dg.d?' cb-cut-moving':'')+(dg.d?.i===i?' cb-cut-lift'+(dg.d.pop?' cb-cut-pop':''):''),'aria-current':!!c.s.id&&c.s.id===current?.id,
              style:{left:c.x+'px',width:c.w+'px',transform:dg.shift(i)}},
              c.s.id&&h('img',{loading:'lazy',alt:'',draggable:false,onDragStart:e=>e.preventDefault(),src:cutThumb(film,v.label,c.s)}),
              c.s.id&&stamp?.(c.s.id),c.s.id&&retextMark(film,v.label,c.s.id),
              c.s.id&&h(RecamMark,{film,version:v.label,shot:c.s.id}),dg.cell(c,i),takeMark(c))),
            cells.filter(c=>c.s.id&&ideaSet.has(c.s.id)).map(c=>h('i',{key:'idea'+c.s.id,className:'cb-idea',role:'img',title:t('导演对这个镜头有话，在右上角的灯里'),'aria-label':t('导演对这个镜头有话，在右上角的灯里'),style:{left:c.x+c.w/2+'px'}})),
            pins?.(xOf),
            skim!=null&&h('i',{className:'cb-skim',style:{left:xOf(skim)+'px'}}),
            h('i',{className:'cb-playhead',style:{left:xOf(frame)+'px'}},dg.editable&&h('b',{className:'cb-cut-grip'})),
            dg.reel(),h('i',{key:'slot',ref:slot,className:'cb-cut-slot',hidden:true}),
            h(Ticks,{marks,frames:v.frames,size,seek,disabled,place:xOf,frameAt}))),
        div('cb-cap'+(dg.tag?' cb-cut-tag':''),!!(words||secs)&&h('span',{ref:tag},words,secs&&h('i',{className:'cb-cap-secs'},secs))))
    }
    STYLES.push(`
 .cb-view .cb-film{height:clamp(56px,var(--cell-tall,1000px),clamp(76px,calc(16vh - 27px),120px));outline:0}
 .cb-view:is(.cb-tall,.cb-big) .cb-film{height:clamp(56px,var(--cell-tall,1000px),clamp(56px,8vh,72px))}
 .cb-film:focus-visible{outline:2px solid var(--focus);outline-offset:4px;border-radius:4px}
 /* The whole picture, the strip's height tall. An upright one can be narrower than the least cell: the well is beside it. */
 .cb-view .cb-cell>img{object-fit:contain;background:var(--well)}
 .cb-cap-secs{margin-left:8px;font-style:normal;font-weight:400;font-variant-numeric:tabular-nums;color:var(--sub)}
`)
    // ------------------------------------------------------------------ his own cut (task AG)
    // Whatever he does on the strip (drags a shot to another place, trims it, adds a beat after it, puts in another take)
    // makes his cut: clips over the director's cut. 我的 | 导演 switches between the two, the arrow takes one step back,
    // 留下 hands it to the director as a chip (POST cut). Until then it lives in sessionStorage, per film and cut.
    // A clip: {key, shot, version, start, full, in, out, hold, caption} (start / full: the shot in that cut's video), or a
    // shelf clip {key, shelf, src, start, full, in, out, hold, thumb} (start read from the shelf's media headers).
    const cutNow={ct:null,strip:null}
    const cutStore=(film,label)=>'clapperboard-cut:'+film+':'+label
    const cutSteps=20,cutFloor={floor:1}
    // What sessionStorage keeps of his cut: the cut now, what was kept of it, and at most the last cutSteps steps back.
    // Older steps are left out; a floor mark carrying how many were dropped then stands at the bottom of the stack (in
    // the saved copy only); undo from there goes to the director's cut, the bottom the whole history had as well.
    // kept.at stays the absolute step it always was: cutStep counts through the floor (or just the stack without one).
    const cutStep=s=>{const f=s.stack?.[0]?.floor?1:0;return f?(s.stack[0].skip||0)+s.stack.length-1:s.stack?.length||0}
    const cutPacked=s=>{
      const floor=s.stack?.[0]?.floor?1:0,steps=floor?s.stack.slice(1):(s.stack||[]),drop=Math.max(0,steps.length-cutSteps)
      if(!drop)return s
      return {...s,stack:[{...cutFloor,skip:(floor?s.stack[0].skip||0:0)+drop},...steps.slice(-cutSteps)]}
    }
    const cutBase=(shots,label)=>shots.map(s=>({key:s.id,shot:s.id,version:label,start:s.start,full:s.end-s.start,in:0,
      out:s.end-s.start,hold:0,caption:s.caption||''}))
    // Where the i-th clip of a cut starts, in frames of that cut: the start a landed cell or a chosen take gives the playhead.
    const cutStart=(clips,i)=>{let at=0;for(let k=0;k<i;k++)at+=clips[k].out-clips[k].in+(clips[k].hold||0);return at}
    const cutBody=c=>c.shelf?{shelf:c.shelf,in:c.in,out:c.out,...(c.hold?{hold:c.hold}:{})}:
      {shot:c.shot,version:c.version,in:c.in,out:c.out,...(c.hold?{hold:c.hold}:{})}
    // The same clips as Host would get them: what 留下 sends, and what kept.sig records of it.
    const cutSig=clips=>JSON.stringify((clips||[]).map(cutBody))
    // <pure:shots>
    // The i-th clip split at one frame of its take, or null where either part would be under half a second (the shortest a
    // trim leaves too). The beat after it stays after the second part. key: what the second part is called on the strip.
    function cutSplitAt(clips,i,frame,fps,key){
      const c=clips[i],at=c&&Math.round(frame)-c.start,least=Math.max(1,Math.round(fps/2))
      if(!c||at-c.in<least||c.out-at<least)return null
      return [...clips.slice(0,i),{...c,out:at,hold:0},{...c,key,in:at},...clips.slice(i+1)]
    }
    // The i-th clip taken out; a cut always keeps one.
    const cutWithout=(clips,i)=>clips.length>1&&clips[i]?clips.filter((_,k)=>k!==i):null
    // </pure:shots>
    // The frame on screen in the take the front clip plays: his cut says it, else it is the director's own frame.
    const cutFrontFrame=(ct,frame)=>ct.here().at??frame
    function cutSplit(ct,frame){
      const i=ct?.editable?ct.here().index:-1,next=i<0?null:cutSplitAt(ct.from(),i,cutFrontFrame(ct,frame),ct.fps,ct.from()[i].key+'~'+Date.now().toString(36))
      if(!next)return false
      cbRecamLeave()
      const at=cutStart(next,i+1)
      ct.edit(next,at);ct.setPlaying(false);ct.setPos(at);ct.setSel(next[i+1].key);ct.setGlanced(null)
      return true
    }
    function cutRemove(ct){
      const i=ct?.editable?ct.here().index:-1,next=i<0?null:cutWithout(ct.from(),i)
      if(!next)return false
      cbRecamLeave()
      const at=cutStart(next,Math.min(i,next.length-1))
      ct.edit(next,at);ct.setPlaying(false);ct.setPos(at);ct.setSel(null);ct.setGlanced(null)
      return true
    }
    const cutSecs=(n,fps)=>(Math.round(n/fps*10)/10).toFixed(1)+' '+t('秒')
    // For the director: what he changed, in plain words, shot by shot. It is also the chip's name in the sent message, so
    // no cut labels or frame numbers here: those are in the EDL the chip points to. A shelf clip is named by its words and
    // the film it came from (the shelf has them; the clip keeps only its id), and said where it goes; a sentence said
    // twice (the same clip used twice, say) is said once.
    function cutSay(clips,shots,label,fps,versions){
      const item=c=>c.shelf?(shelfItems||[]).find(x=>x.id===c.shelf):null,cap=c=>c.caption||item(c)?.caption||''
      const name=c=>cap(c)?'「'+cap(c)+'」':c.shelf?'收藏里的一镜':'这一镜'
      const said=[],secs=n=>cutSecs(n,fps)
      // The order of his own film's shots; shelf clips are said where they go, below. A shot taken out or split is said
      // as that, not as another order: the shots still there are compared, the parts of one shot side by side as one.
      const own=clips.filter(c=>!c.shelf),parts=c=>c.shelf?[]:own.filter(x=>x.shot===c.shot)
      const order=own.map(c=>c.shot).filter((x,i,l)=>x!==l[i-1]).join(' '),was=shots.map(s=>s.id).filter(x=>own.some(c=>c.shot===x)).join(' ')
      for(const s of shots)if(!own.some(c=>c.shot===s.id))said.push('拿掉'+name(s))
      if(order!==was)said.push('顺序改成 '+clips.map(name).join(' → '))
      clips.forEach((c,i)=>{
        const from=item(c)?.from?.title
        if(c.shelf)said.push('把收藏里'+(cap(c)?'「'+cap(c)+'」':'的一镜')+(from?'（来自《'+from+'》）':'')+(i?'接在'+name(clips[i-1])+'后面':'放在最前面'))
        else if(c.version!==label){const at=versions?.find(x=>x.label===c.version)?.at;said.push(name(c)+'换成'+(at?stamp(at)+' 交的那一版':'之前一版')+'的拍法')}
        const all=parts(c)
        if(all.length>1)said.push(name(c)+'切成 '+all.length+' 段：'+all.map(x=>secs(x.in)+'到 '+secs(x.out)).join('、'))
        else if(c.in>0||c.out<c.full)said.push(name(c)+'剪到 '+secs(c.out-c.in)+[c.in>0&&'，开头去掉 '+secs(c.in),c.out<c.full&&'，结尾去掉 '+secs(c.full-c.out)].filter(Boolean).join(''))
        if(c.hold)said.push(name(c)+'结尾多停 '+secs(c.hold))
      })
      const total=clips.reduce((a,c)=>a+c.out-c.in+(c.hold||0),0)
      return ([...new Set(said)].join('；')||'按导演的拼法')+'；一共 '+secs(total)
    }
    // Server records back into clips: the director's cut from its shot list, other takes from GET takes, shelf clips
    // from their media headers. Anything that cannot be found leaves the record alone (null).
    async function cutFromRecord(rec,film,shots,label){
      const out=[]
      for(const [i,c] of rec.clips.entries()){
        const hold=c.hold||0
        if(c.shelf){
          const m=await cutShelfMeta(c.shelf);if(!m)return null
          out.push({key:'shelf-'+c.shelf+'-'+i,shelf:c.shelf,src:m.src,start:m.start,full:m.frames,in:c.in??0,out:c.out??m.frames,hold,caption:''})
          continue
        }
        let s=c.version===label&&shots.find(x=>x.id===c.shot),start,full
        if(s){start=s.start;full=s.end-s.start}
        else{
          const list=await request('takes',{film,shot:c.shot}).catch(()=>null),k=list?.find(x=>x.version===c.version)
          if(!k)return null
          start=k.start;full=k.frames;s=shots.find(x=>x.id===c.shot)
        }
        out.push({key:out.some(x=>x.key===c.shot)?c.shot+'-'+i:c.shot,shot:c.shot,version:c.version,start,full,in:c.in??0,out:c.out??full,hold,caption:s?.caption||''})
      }
      return out
    }
    async function cutShelfMeta(id){
      try{
        const src=url('shelf.media',{id}),r=await fetch(src,{headers:{Range:'bytes=0-0'}})
        if(!r.ok)return null
        const start=+r.headers.get('x-clapperboard-start'),frames=+r.headers.get('x-clapperboard-frames')
        r.body?.cancel?.()
        return Number.isFinite(start)&&frames>0?{src,start,frames,fps:+r.headers.get('x-clapperboard-fps')||null}:null
      }catch{return null}
    }
    // Where his cut stands the moment it first comes up over the director's cut: the frame on screen, carried into the cut.
    // frame is the director's frame on screen (o.frame), shots its shot list, label the cut it belongs to, clips the cut
    // coming up. A clip of that very take keeps the frame where it was in its shot (trim and beat taken off: clamped into
    // what is left of that clip, so a frame cut off stays on the same cell); a clip from another take takes the same
    // place in the shot; a frame on no shot falls back to its place in time, clamped into the cut. Pure; tested by
    // test/cut-pos.test.js.
    function cbCutPos(frame,clips,shots,label){
      let at=0
      for(const c of clips||[]){
        const len=Math.max(0,(c.out||0)-(c.in||0))
        if(!c.shelf){
          const d=(shots||[]).find(s=>s.id===c.shot)
          if(d&&frame>=d.start&&frame<d.end){
            const local=frame-(c.version===label?c.start:d.start)-(c.in||0)
            return at+Math.max(0,Math.min(Math.round(local),Math.max(0,len-1)))
          }
        }
        at+=len+(c.hold||0)
      }
      return Math.max(0,Math.min(Math.round(frame),Math.max(0,at-1)))
    }
    function useCut(o){
      const {id,v,label,shots,sid,setOffer,fail,seek,data,muted,frame,blocked}=o,mark=()=>{own.current={f:frame,t:performance.now()}}
      const store=cutStore(id,label),fps=v.fps
      const read=()=>{try{const s=JSON.parse(sessionStorage.getItem(store)||'null');return s?.clips?.length?{...cutPacked(s),store}:null}catch{return null}}
      const [raw,set]=useState(read)
      const [mine,setMine]=useState(true),[pos,setPos]=useState(0),[playing,setPlaying]=useState(false)
      const [glanced,setGlanced]=useState(null),[sel,setSel]=useState(null),[busy,setBusy]=useState(false)
      // While a handle is held: the clips as they would be, shown but not yet a step.
      const [trial,setTrial]=useState(null)
      const [sent,setSent]=useState(null)
      // Locked as Host has it, never by what came in (pictures that did not load do not open it again). A sent cut that still
      // holds him (blocking: its base is the latest version, Host takes no new cut on any) locks every board of the film; the
      // board it was laid out on shows what went until the director closes it (Host refuses the same base again). A board
      // Host turned away (409 already_sent) stays locked until Host's cut changes.
      const server=useLoad('cut',{film:id}),cur=server.data||null,rec=cur?.base===label?cur:null
      const [refused,refuse]=useState(null)
      const locked=!!cur?.blocking||rec?.state==='sent'||refused===store+'|'+(cur?cur.id+'/'+cur.state:'')
      const st=raw?.store===store?raw:null,now=useRef(),storeNow=useRef(store),me=useRef(null),loaded=useRef(''),own=useRef({f:-1,t:0})
      // The director's frame he was on when the first step of this cut was taken: undo leaving no cut goes back to it.
      const origin=useRef(null),clipsNow=useRef(null),frameNow=useRef(frame)
      frameNow.current=frame
      now.current=st;storeNow.current=store
      // 每轮 film 轮询（Room 的 FilmPoll）到了，看自己的 cut 有没有变；答案一样就不 setState。上一次 cutFromRecord
      // 没成功（loaded 被置 ''）时仍走 reload()（换一个新对象），让下面那个 effect 把记录再读一次。
      function pollCut(){if(rec&&loaded.current!==rec.id+rec.state)server.reload();else server.reloadSame()}
      useFilmPoll(pollCut)
      // His cut seen going out with a message: ask Host at once, so the board locks as he sends it, not at the next poll.
      useEffect(()=>onChipSent(src=>{if(src.startsWith('clapperboard-cut:'))server.reload()}),[])
      useEffect(()=>{
        mark();setPlaying(false);setPos(0);setSel(null);setMine(true);setTrial(null);setSent(null);loaded.current='';origin.current=null
        if(raw?.store!==store)set(read())
      },[store])
      useEffect(()=>{try{if(st)sessionStorage.setItem(store,JSON.stringify(cutPacked(st)));else if(!raw||raw.store===store)sessionStorage.removeItem(store)}catch{}},[raw])
      // Gone from the page: nothing may still reach this board through cutNow (a late shelf answer, the shelf's seams).
      useEffect(()=>()=>{if(cutNow.ct?.me===me)cutNow.ct=null},[])
      // A cut he kept and has not sent comes back as his; a sent one shows as he laid it out, and cannot change. Its
      // pictures not in (the network, a shelf clip's media): tried again with Host's next answer, still locked meanwhile.
      useEffect(()=>{
        if(!rec||!shots.length||loaded.current===rec.id+rec.state)return
        loaded.current=rec.id+rec.state
        // Sent (or already made into a new cut by the director): what he kept is no longer his to change. His own copy
        // goes only while it is still exactly that one; steps he took after it stay his.
        const s=now.current
        if(rec.state!=='draft'&&s?.kept?.id===rec.id&&cutSig(s.clips)===s.kept.sig)set(null)
        if(rec.state!=='draft'&&rec.state!=='sent'){setSent(null);return}
        if(rec.state==='draft'&&s)return
        let live=true,done=false
        cutFromRecord(rec,id,shots,label).then(list=>{
          done=true
          if(!live)return
          if(!list){loaded.current='';return}
          // A cut coming back from Host with none of his up: its playhead starts where he is looking, as any other cut coming up.
          if(!clipsNow.current)starts(list)
          if(rec.state==='sent'){setSent(list);setTrial(null)}
          else set({store,clips:list,stack:[null],kept:{id:rec.id,sig:cutSig(list),at:1}})
        })
        return ()=>{live=false;if(!done)loaded.current=''}
      },[rec?.id,rec?.state,shots.length,server.data])
      // The director's cut takes the picture back when something about it starts (a circle, a comparison, a step from the
      // lamp) or when anything but this cut moves its position (the lamp, the notes, the arrow keys); 我的 brings his back.
      const clips=locked?sent:(trial||st?.clips||null)
      clipsNow.current=clips
      // His cut coming up over the director's cut: where its playhead starts is decided here and nowhere else. The frame on
      // screen is carried into the cut (cbCutPos); a gesture that knows its cell (the cell a move landed on, the take put
      // in) says so with `at`. origin is the director's frame before the first step, for undo back to no cut.
      function starts(next,at){
        let end=0
        for(const c of next)end+=Math.max(0,(c.out||0)-(c.in||0))+(c.hold||0)
        origin.current=frameNow.current
        setPos(limit(at==null?cbCutPos(frame,next,shots,label):Math.round(at),0,Math.max(0,end-1)))
      }
      useEffect(()=>{if(blocked){setPlaying(false);setGlanced(null);setMine(false)}},[blocked])
      const seen=useRef(frame)
      useEffect(()=>{
        const was=own.current,prev=seen.current
        seen.current=frame
        if(prev===frame||!mine||!clips||o.playing||(was.f===frame&&performance.now()-was.t<1500))return
        setPlaying(false);setGlanced(null);setMine(false)
      },[frame])
      let at=0
      const segs=(clips||[]).map(c=>{const len=c.out-c.in,s={...c,len,at,end:at+len+(c.hold||0)};at=s.end;return s})
      const total=Math.max(1,at),segAt=f=>segs.find(s=>s.at<=f&&s.end>f)||segs.at(-1)
      const on=!!clips&&mine
      // ---- The one place that says what is in front of him (FX-cut). A cell of the strip as it really plays:
      //   board  whose board it is (film and cut); an answer that comes back to another board is dropped
      //   key, index  the cell on the strip and its place there (his cut when it is up, else the director's)
      //   film, version, shot, from, to  the take that plays, frames in that cut's video; shelf  a shelf clip instead
      //   plain  what shows is the director's own picture at the director's frame, so what is drawn over the director's
      //          video (改字, 换个角度) fits it: not on another take or a shelf clip, not while his cut plays
      // here() is the cell under the playhead; cell(i) the i-th cell. 收藏, 改字, 换个角度 and 用在这里 ask these.
      const none={board:store,key:null,index:-1,plain:true}
      const take=(c,index)=>!c?none:{board:store,key:c.key,index,film:id,shot:c.shot||null,version:c.shelf?null:c.version,
        shelf:c.shelf||null,from:c.start+c.in,to:c.start+c.out,plain:!c.shelf&&c.version===label}
      // His cut up: the cell his picture shows (a skim on the strip, else the playhead) and `at`, the frame on screen in that
      // cell's video (its trim taken off; a beat after it holds its last frame). Playing his cut moves only his position,
      // so the director's video can stand on another shot: plain only while it stands on that very frame of his own cut.
      const shownAt=()=>{
        const p=glanced??pos,s=segAt(p)
        return s?{s,at:s.start+s.in+limit(p-s.at,0,s.len-1)}:null
      }
      function here(){
        if(on){
          const x=shownAt(),c=take(x?.s,x?segs.indexOf(x.s):-1)
          return x?{...c,at:x.at,plain:c.plain&&!playing&&!trial&&x.at===frame}:c
        }
        const i=shots.findIndex(x=>x.start<=frame&&x.end>frame)
        return i<0?none:take(cutBase([shots[i]],label)[0],i)
      }
      // Standing still on the director's own picture in his cut (stopped, dropped, stepped back, 我的 again): the director's
      // video goes to that same frame, as a press on the strip takes it, so 改字 and 换个角度 are there and on what he sees.
      const want=on&&!playing&&!trial&&glanced==null?shownAt():null
      const wantAt=want&&!want.s.shelf&&want.s.version===label?limit(want.at,0,v.frames-1):null
      useEffect(()=>{if(wantAt!=null&&wantAt!==frame){own.current={f:wantAt,t:performance.now()};seek(wantAt)}},[wantAt])
      const from=()=>st?.clips||cutBase(shots,label)
      function edit(next,at){
        const s=now.current
        if(locked)return
        if(s?.kept&&cutSig(next)===cutSig(cutBase(shots,label)))return stepBack(true)
        if(!clips)starts(next,at)
        set({store,clips:next,stack:[...(s?.stack||[]),s?.clips||null],kept:s?.kept||null})
        mark();setMine(true);setTrial(null)
        setOffer({id:'cut'+performance.now(),kind:'cut',act:undo})
      }
      // The trim preview (trial) is his cut up for the first time just as much as a finished step: it starts on the frame
      // he was on. Once a cut is up, only edit()/place()/seek move the playhead.
      function trialTo(next){
        if(next&&!clips){starts(next);setMine(true)}
        setTrial(next)
      }
      // One step back. A joined chip follows committed edits in either direction. Only the director's cut has nothing to send.
      function undo(){return stepBack(false)}
      function stepBack(toBase){
        const s=now.current
        if(!s||locked)return
        setPlaying(false);setTrial(null);setSel(null);o.unpick?.()
        setOffer(x=>x?.kind==='cut'?null:x)
        // Under the last step kept across a reload there is only the mark of the older ones: one more undo is the
        // director's cut again, as at the bottom of a whole history (he is never left on a cut he cannot get out of).
        const top=s.stack.at(-1),prev=toBase===true||top?.floor?null:top
        const next=prev&&cutSig(prev)!==cutSig(cutBase(shots,label))?{...s,clips:prev,stack:s.stack.slice(0,-1)}:null
        if(!next){
          // Back on the director's cut: the picture and the playhead return to the frame he was on before the first step.
          const back=origin.current
          origin.current=null
          setPos(0)
          if(back!=null)seek(back)
        }
        if(!next&&s.kept)forget(s.kept.id,()=>set(x=>x===next&&storeNow.current===s.store?s:x))
        set(next)
      }
      // A keep taken back: its chip comes out first, then Host's draft goes (the chip goes back if Host fails). Gone to the
      // director already: nothing is cleared, the board locks on what went.
      async function forget(cut,back){
        try{
          const joined=chipAt(sid,'cut:'+id)?.source==='clapperboard-cut:'+cut
          await withdraw(sid,'clapperboard-cut:'+cut,async()=>{
            const r=await request('cut',{film:id})
            if(r?.id!==cut)return
            if(r.state==='sent')throw Object.assign(Error('sent'),{code:'already_sent'})
            if(r.state==='draft')await post('cut.clear',{film:id})
          })
          if(joined&&storeNow.current===store&&!now.current)showUpdate('removed')
          server.reload()
        }catch(e){back?.();if(e.code==='already_sent')turnedAway();else fail(e)}
      }
      // Host turned this board away (409 already_sent: what he kept went out meanwhile). Nothing here is cleared and no error
      // shows: the board locks as Host has it now, on what went.
      async function turnedAway(){
        const at=store,r=await request('cut',{film:id}).catch(()=>undefined)
        if(r!==undefined)refuse(at+'|'+(r?r.id+'/'+r.state:''))
        server.reload()
      }
      // 留下 sends the clips as they are now. Its answer only records what went (kept: its id, its clips' sig, the step
      // it was on); he may have gone on cutting meanwhile and that stays as it is. Taken back past while on its way: it goes.
      // One chip for the film's cut (cut:<film>, as Host keeps one cut a film): a new keep takes the old chip's place, also
      // one kept on another version; one that cannot come out keeps nothing (swapChip).
      const [updated,showUpdate]=useState(null),attempted=useRef(null)
      useEffect(()=>{
        if(!updated)return
        const timer=setTimeout(()=>showUpdate(null),2200)
        return ()=>clearTimeout(timer)
      },[updated])
      // Only committed gestures change st.clips. Coalesce edits made during a write; never
      // opt a removed chip back in. Undo and a fresh drag go through the same write.
      useEffect(()=>{
        if(!st?.kept||busy||locked||attempted.current===st.clips||cutSig(st.clips)===st.kept.sig)return
        if(chipAt(sid,'cut:'+id)?.source!=='clapperboard-cut:'+st.kept.id)return
        attempted.current=st.clips
        keep(true)
      },[st?.clips,st?.kept,busy,locked])
      async function keep(auto=false){
        auto=auto===true
        const s=now.current
        if(!s||busy||locked)return
        const sig=cutSig(s.clips),key='cut:'+id,was=s.kept&&'clapperboard-cut:'+s.kept.id
        if(s.kept?.sig===sig){
          if(!sid)return
          if(chipAt(sid,key)?.source===was&&chipAt(sid,key)?.r.sig===sig)return revealChat(sid)
          // Gone out with a message (not deleted by hand): Host has it as sent; the board locks once it says so.
          if(chipSent(was))return server.reload()
        }
        setBusy(true)
        try{
          const write=async()=>{
            const r=await post('cut',{film:id,base:label,clips:s.clips.map(cutBody)})
            return {id:r.id,r:{kind:'cut',film:id,id:r.id,version:label,sig,say:cutSay(s.clips,shots,label,fps,data.versions),edl:r.edlPath,
              see:cutSee(s.clips,id)},label:t('我的拼法')}
          }
          const r=auto?await write():await swapChip(sid,key,write,fail)
          const kept={id:r.id,sig,at:auto?s.kept.at:cutStep(s)},cur=now.current
          if(auto){
            if(chipAt(sid,key)?.source!==was)return
            putChip(sid,key,r.r,r.label)
            showUpdate(r.id)
          }
          if(storeNow.current!==s.store){
            // Another film or cut up by now: the record goes where that cut is kept on this page.
            try{const x=JSON.parse(sessionStorage.getItem(s.store)||'null');if(x?.clips)sessionStorage.setItem(s.store,JSON.stringify(cutPacked({...x,kept})))}catch{}
          }else if(!cur)forget(r.id)
          else set(x=>x?.store===s.store?{...x,kept}:x)
          server.reload()
        }catch(e){if(e.code==='already_sent')turnedAway();else fail(e)}finally{setBusy(false)}
      }
      function seekMine(f){
        setPlaying(false)
        const p=limit(Math.round(f),0,total-1),s=segAt(p)
        setPos(p);setSel(s?.key||null);setGlanced(null)
        const d=s&&!s.shelf&&shots.find(x=>x.id===s.shot)
        // A clip from the shelf is in no cut of the director's: nothing on the row under the picture can act on it.
        if(s?.shelf)o.unpick?.()
        if(d){const f=limit(Math.round(s.version===label?d.start+s.in+Math.min(p-s.at,s.len-1):d.start),0,v.frames-1);own.current={f,t:performance.now()};seek(f)}
      }
      function skip(dir){
        const i=segs.indexOf(segAt(pos)),s=segs[i],to=dir<0?(s&&pos-s.at>fps/2?s:segs[i-1]):segs[i+1]
        seekMine(to?to.at:dir<0?0:total-1)
      }
      // After a drop: the playhead on the clip that moved, wherever it landed.
      function place(next,i){
        const at=cutStart(next,i)
        setPlaying(false);setPos(at);setSel(next[i].key);setGlanced(null)
      }
      function toggle(){
        if(playing)return setPlaying(false)
        if(pos>=total-1)setPos(0)
        setSel(null);setPlaying(true)
      }
      // The director's picture from frame f, playing (o.go: the viewer's own play button).
      function watch(f){seek(f);o.go?.()}
      // 「已加入」只在条真的在输入口里时才亮（Viewer 订着条的变动，会重画到这里）：他在输入口里把「我的拼法」删了，
      // 拼法还在板上，这个钮回到没加入的样子；再按就是重新加入。后台那份待发稿由 30-chat.js 在恢复过期后清。
      const kept=!!st?.kept&&st.kept.sig===cutSig(st.clips)&&(!sid||chipAt(sid,'cut:'+id)?.source==='clapperboard-cut:'+st.kept.id||chipSent('clapperboard-cut:'+st.kept.id)||chipSentOff('clapperboard-cut:'+st.kept.id))
      // A trim rebuilds the preview on each move but does not replace its committed list.
      const ct={on,any:!!clips,mine,locked,clips,revision:st?.clips||shots,segs,total,pos,playing,sel,fps,label,film:id,shots,muted,glanced,trial,busy,
        editable:!locked&&(mine||!clips),from,me,board:store,here,cell:i=>take((on?clips:cutBase(shots,label))[i],i),plain:here().plain,
        edit,undo,keep,toggle,watch,skip,place,seek:seekMine,setPos,setPlaying,setTrial:trialTo,setSel,setGlanced,segAt}
      cutNow.ct=ct
      ct.head=!clips?updated==='removed'&&h('span',{role:'status',className:'cb-cut-removed'},t('拼法和导演的一样了，已从要发的话里拿掉')):group(
        div('cb-group cb-cut-switch',btn(t('我的'),()=>{o.stop?.();mark();setMine(true)},mine?'cb-on':'',{'aria-pressed':mine}),
          btn(t('导演'),()=>{setPlaying(false);setGlanced(null);setMine(false)},mine?'':'cb-on',{'aria-pressed':!mine})),
        !locked&&tool('undo','撤销',undo,{...tip('撤销'),'data-cut-undo':''}),
        !locked&&btn(group(icon('check'),span('cb-cut-word',t(kept?'已加入':'加入')),
          kept&&updated===st.kept.id&&h('span',{className:'cb-cut-update',role:'status'},t('要发的拼法已更新'))),keep,
          'cb-cut-keep'+(kept?' cb-cut-kept':''),{disabled:busy,'aria-label':t(kept?'已加入':'加入要发的话'),title:t(kept?'已经在要发的话里，点一下去看':'加入要发的话'),'aria-pressed':kept}))
      ct.layer=on&&h(CutPlayer,{ct})
      return ct
    }
    // The strip and the deck while his cut is up: his clips are the cells (a cell's frames are its place in his cut), the
    // position and the length are his. The rings and the lamp's dots stay with the director's cut.
    function cutStrip(ct,p){
      if(!ct.on)return {...p,cut:ct}
      const shots=ct.segs.map(s=>({id:s.key,start:s.at,end:s.end,caption:s.caption,clip:s}))
      // The stamp on each cell asks for the shot behind its clip; one table for the cut (the first seg of a key, as find
      // gave it) instead of a walk over every seg for every cell.
      const shotOfKey=new Map()
      for(const s of ct.segs){const key=s.key;if(!shotOfKey.has(key))shotOfKey.set(key,s.shot)}
      return {...p,cut:ct,v:{...p.v,frames:ct.total},shots,current:shots.find(s=>s.start<=ct.pos&&s.end>ct.pos),marks:[],ideas:[],lit:null,
        frame:Math.min(ct.pos,ct.total-1),seek:ct.seek,glance:ct.setGlanced,picked:ct.sel,pins:null,
        // A press on a cell has already chosen it (seek); Enter on the strip chooses the clip under the playhead here.
        pick:(tab,keys,shot)=>{
          const s=ct.segs.find(s=>s.at<=ct.pos&&s.end>ct.pos)
          if(s?.shelf&&!tab)return
          if(keys&&!tab&&s)ct.setSel(s.key)
          p.pick?.(tab,keys,shot)
        },
        stamp:k=>p.stamp?.(shotOfKey.get(k))}
    }
    // The time under the strip, his cut's or the film's. Stopped on the last frame it says the whole length: 00:11 / 00:12
    // read as not played to the end. name: the shot in front of him, while a panel lies over the strip that would say it.
    const clockRow=({at,end,fps,still,total=time(end/fps),name})=>span('cb-clock',group(still&&at>=end-1?total:time(at/fps),span('cb-total',' / '+total),!!name&&span('cb-clock-shot',name)))
    function cutDeck(ct,deck,panel){
      if(!ct.on)return deck
      return div('cb-transport',clockRow({at:ct.glanced??ct.pos,end:ct.total,fps:ct.fps,still:!ct.playing&&ct.glanced==null,total:ct.total/ct.fps<60?cutSecs(ct.total,ct.fps):undefined,name:panel&&ct.segAt(ct.pos)?.caption}),
        div('cb-deck',tool('left','上一个镜头',()=>ct.skip(-1)),
          btn(h(PlayIcon,{playing:ct.playing}),ct.toggle,'cb-play',{'aria-label':t(ct.playing?'暂停':'播放')}),
          tool('right','下一个镜头',()=>ct.skip(1))),
        deck.props.children[2])
    }
    // The chip shows his cut as a row of four cells (the composer draws at most four pictures): the first three clips and
    // the last one, repeated when the cut is shorter.
    function cutSee(clips,film){
      const pick=clips.length>4?[...clips.slice(0,3),clips.at(-1)]:clips,pic=c=>c.shelf?rel('shelf.thumb',{id:c.shelf}):rel('thumb',{film,version:c.version,shot:c.shot})
      return [0,1,2,3].map(i=>pic(pick[Math.min(i,pick.length-1)]))
    }
    const cutThumb=(film,label,s)=>!s.clip?thumb(film,label,s.id):s.clip.shelf?s.clip.thumb||url('shelf.thumb',{id:s.clip.shelf}):thumb(film,s.clip.version,s.clip.shot)
    STYLES.push(`
 .cb-view .cb-cut-switch button{min-width:56px;padding:0 14px;justify-content:center;color:var(--sub)}
 .cb-view .cb-cut-switch button.cb-on{color:var(--blue)}
 .cb-view .cb-head>.cb-cut-switch+.cb-tool{border-radius:50%;color:var(--sub);corner-shape:round}
 /* Not in the message yet: the one thing to press next, in the look of every such button (while he is choosing a take or a
    sample, that panel has its own). Once in, it only says so. */
 .cb-view .cb-cut-keep{border-radius:999px;padding:0 16px 0 12px;background:var(--ink);color:var(--paper);font-size:14px;font-weight:600}
 .cb-view .cb-cut-keep svg{color:inherit}
 .cb-view:has(.cb-pick-box) .cb-cut-keep{background:var(--raise);color:var(--ink)}
  .cb-view .cb-cut-keep.cb-cut-kept{position:relative;overflow:visible;background:var(--raise);color:var(--ink);font-weight:500}
  .cb-view .cb-cut-update{position:absolute;top:100%;right:0;pointer-events:none;background:var(--raise);color:var(--ink);padding:6px 12px;border-radius:16px;white-space:nowrap}
  .cb-view .cb-cut-removed{position:absolute;z-index:4;top:100%;left:50%;transform:translateX(-50%);pointer-events:none;background:var(--raise);color:var(--ink);padding:6px 12px;border-radius:16px;width:max-content;max-width:96%;font-size:13px}
 .cb-view .cb-cut-keep:not(.cb-cut-kept,:disabled):hover{background:color-mix(in oklab,var(--ink) 88%,var(--paper))}
 .cb-view .cb-cut-switch button,.cb-view .cb-cut-keep{white-space:nowrap;flex:none}
 .cb-view .cb-head>.cb-cut-switch{flex:none}
 .cb-view .cb-head:has(.cb-cut-switch)>button{white-space:nowrap}
 @container (width < 720px){
  .cb-view .cb-head:has(.cb-cut-switch) .cb-version>.cut{display:none}
  .cb-view .cb-head:has(.cb-cut-switch) .cb-version{gap:4px}
  .cb-view .cb-cut-switch button{min-width:44px;padding:0 8px}
  /* 加入 changes what will be sent: it keeps its word at every width (a lone check read as 「done」); the check gives way. */
  .cb-view .cb-cut-keep{padding:0 12px}
  .cb-view .cb-cut-keep>svg{display:none}
 }
 @container (width < 600px){.cb-view .cb-head:has(.cb-cut-switch)>.cut{display:none}}
 .cb-cut-layer{position:absolute;inset:0;pointer-events:none}
 .cb-view:has(.cb-cut-layer) .cb-tools:not(.cb-pick-row) .cb-group>button{opacity:.35;pointer-events:none}
 .cb-cell.cb-cut-moving{transition:transform 140ms var(--curve)}
 .cb-cell.cb-cut-lift{transition:none;z-index:6;pointer-events:none;box-shadow:0 10px 24px rgba(0,0,0,.5)}
 .cb-cell.cb-cut-lift::before{opacity:0}
 .cb-film:has(.cb-cut-lift){cursor:grabbing}
 .cb-view .cb-cut-hold{position:absolute;z-index:3;right:0;top:0;bottom:0;height:auto;min-width:0;padding:0;border-radius:0;
  background:repeating-linear-gradient(-45deg,#1117 0 4px,#fff4 4px 6px);border-left:1px solid #fff8;cursor:pointer}
 .cb-view .cb-cut-hold:not(:disabled):hover{background:repeating-linear-gradient(-45deg,#1115 0 4px,#fff7 4px 6px)}
 .cb-view .cb-cut-trim{position:absolute;z-index:7;top:50%;display:grid;place-items:center;width:44px;height:44px;margin:-22px 0 0 -36px;padding:0;
  background:none;cursor:ew-resize;touch-action:none}
 .cb-view .cb-cut-trim::before{translate:14px 0}
 .cb-view .cb-cut-trim.cb-cut-end{margin-left:-8px}
 .cb-view .cb-cut-trim.cb-cut-end::before{translate:-14px 0}
 .cb-view .cb-cut-trim:hover{background:none}
 .cb-cut-trim::before{content:'';width:4px;height:22px;border-radius:4px;background:var(--ink);box-shadow:0 0 0 4px var(--accent);transition:transform 140ms var(--curve)}
 .cb-cut-trim:hover::before,.cb-cut-trim.cb-on::before{transform:scaleY(1.15)}
 .cb-cut-slot{position:absolute;z-index:6;top:-6px;bottom:-6px;width:3px;margin-left:-1.5px;border-radius:2px;background:var(--accent);pointer-events:none}
 .cb-cut-grip{position:absolute;left:50%;top:-22px;width:44px;height:36px;margin-left:-22px;cursor:ew-resize;pointer-events:auto}
 [data-composer-chip^="clapperboard-cut:"]>span>[aria-hidden]{width:63px!important;background-size:15px 18px!important;
  background-position:0 0,16px 0,32px 0,48px 0!important}
 .cb-cut-tag span{padding:0 8px;border-radius:4px;background:var(--raise-2);color:var(--ink)}
`)
    // What is in front of him, for the parts outside the board (the shelf, the picked row): the board in view's here(),
    // or plain with nothing when no board is up (no strip, no cut of his): the director's picture as ever.
    function cbCutHere(){return cutNow.ct?.here()||{board:null,key:null,index:-1,plain:true}}
    // A shelf clip that a cut of his on this page still has, kept or not: the shelf must not let it go (as Host's 409 in_use
    // for kept and sent ones). Every film's cut on this page is in sessionStorage.
    function cbCutHolds(shelf){
      try{
        for(let k=0;k<sessionStorage.length;k++){
          const key=sessionStorage.key(k)
          if(key?.startsWith('clapperboard-cut:')&&JSON.parse(sessionStorage.getItem(key)||'null')?.clips?.some(c=>c.shelf===shelf))return true
        }
      }catch{}
      return !!cutNow.ct?.from().some(c=>c.shelf===shelf)
    }
    // The seam with the shelf (another part): a shelf clip into his cut before the index-th cell, as one more step; and
    // where a point on the screen would land on the strip (-1 off it), drawing the line there; null wipes the line.
    // Where "after the cell in front of him" is on the strip now (his cut when it is up, else the director's): -1 when the
    // strip cannot take a clip (no strip, his cut sent, or the director's cut up over his own).
    function cbCutIndexAfter(){
      const ct=cutNow.ct
      if(!ct?.editable)return -1
      const list=ct.from(),k=list.findIndex(c=>c.key===ct.here().key)
      return k<0?list.length:k+1
    }
    // The place is taken now, as the cell it follows; the clip goes in once its media headers are read, on the same board
    // only (film and cut as when asked; another board or none: nothing goes in) and after that same cell wherever it is by
    // then. once: the same shelf clip already stands right there (用在这里 pressed again) — nothing more goes in.
    async function cbCutInsert(clip,index,once){
      const ct0=cutNow.ct
      if(!ct0?.editable||!clip?.shelf)return false
      const list=ct0.from(),i0=limit(index,0,list.length),after=i0>0?list[i0-1].key:null,board=ct0.board
      const m=await cutShelfMeta(clip.shelf),ct=cutNow.ct
      if(!m||!ct?.editable||ct.board!==board)return false
      const next=ct.from().slice(),k=after==null?0:next.findIndex(c=>c.key===after)+1,i=k>0||after==null?k:limit(i0,0,next.length)
      if(once&&next[i]?.shelf===clip.shelf)return true
      next.splice(i,0,{key:'shelf-'+clip.shelf+'-'+Date.now(),shelf:clip.shelf,src:m.src,start:m.start,full:m.frames,
        fps:m.fps||undefined,in:0,out:m.frames,hold:0,caption:'',thumb:clip.thumb||url('shelf.thumb',{id:clip.shelf})})
      ct.edit(next)
      return true
    }
    function cbCutDropIndex(x,y){
      const s=cutNow.strip,line=s?.slot.current,r=s?.view.current?.getBoundingClientRect()
      const off=()=>{if(line)line.hidden=true;return -1}
      if(x==null||!r||!cutNow.ct?.editable||!s.cells[0]?.s.id||x<r.left||x>r.right||y<r.top-24||y>r.bottom+24)return off()
      const at=x-r.left+s.off,n=s.cells.findIndex(c=>at<c.x+c.w/2),i=n<0?s.cells.length:n
      const last=s.cells.at(-1)
      if(line){line.hidden=false;line.style.left=(i<s.cells.length?s.cells[i].x-s.GAP/2:last.x+last.w+s.GAP/2)+'px'}
      return i
    }
    // ------------------------------------------------------------------ hands on the strip (task AG)
    // A cell's body: a press goes there as before. Pulled smoothly (past 5px) the playhead follows the pointer and the
    // picture shows that frame, as dragging the grip on the playhead does; let go and it stays there. Held still for
    // 0.4s (moving no more than 5px) or shaken quickly left and right, the cell lifts: it pops up, the others make room,
    // and it lands where it is let go. Once pulled past 5px a rest no longer lifts it (that is a scrub resting on a
    // frame); a quick shake still does, and puts the playhead back where the press was. A shake is 3 direction reversals
    // inside 450ms, each swing 6px to about half a cell wide (a narrow cell takes up to one), the whole shake inside about one
    // cell (cbShake below).
    // Where the cells do not fit, the strip scrolls itself near either edge. Let go over the shelf, it goes there instead (cbShelfAdd)
    // and the order stays. The picked cell has a blue handle either side (trim within the shot; the picture shows the
    // frame at the edge; ← → on a handle move it a tenth of a second). 结尾多停半秒 is under 更多 on its row (44-pick.js: a
    // beat, half a second holding the last frame, up to two seconds); the striped beat goes again when pressed. Taking hold
    // of the strip (a cell lifted to move, a trim handle) or putting a beat in is leaving the picture's 换个角度 (52-recam.js), as Esc does: cbRecamLeave() closes the white model and keeps nothing.
    Object.assign(paths,{takes:'M8 8V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-3M4 9a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z'})
    // A cell still under the hand this long, with no more than 5px of movement, lifts (touch has no easy shake).
    const holdMs=400
    // A quick left-right shake of a cell: at least 3 direction reversals inside 450ms, every swing (one turning point to
    // the next, the press being the first extreme) from 6px to about half a cell wide — but never wider than one cell,
    // because the hand does not shrink with a small cell; a 44px cell takes up to 44px a swing, a 121px cell half +8px.
    // The whole shake stays inside about one cell. Samples are {t,x}: ms and page px, from the press to now, in order.
    // A slow back-and-forth (finding a frame; a swing 300ms or more), a large sweep, a one-way pull or a 1-2px hand
    // tremor is not a shake. Pure; tested by test/strip-shake.test.js.
    function cbShake(samples,cellW){
      if(!Array.isArray(samples)||samples.length<4||!(cellW>0))return false
      const windowMs=450,minSwing=6,maxSwing=Math.min(cellW,Math.max(cellW/2,48)+8),maxSpan=cellW+16
      // Confirmed turning points: a reversal counts only once the pointer has come 6px back from the extreme, so a
      // 1-2px tremor never turns anything. `start` is the extreme the first leg set out from.
      const turns=[]
      let start=null,dir=0,lo={x:samples[0].x,t:samples[0].t},hi={x:lo.x,t:lo.t}
      for(let i=1;i<samples.length;i++){
        const s=samples[i]
        if(!dir){
          if(s.x<lo.x)lo={x:s.x,t:s.t}
          if(s.x>hi.x)hi={x:s.x,t:s.t}
          if(hi.x-lo.x>=minSwing){
            dir=s.x===hi.x?1:s.x===lo.x?-1:s.x-lo.x>=hi.x-s.x?1:-1
            start=dir>0?lo:hi
          }
        }else if(dir>0){
          if(s.x>hi.x)hi={x:s.x,t:s.t}
          if(hi.x-s.x>=minSwing){turns.push({x:hi.x,t:hi.t});dir=-1;lo={x:s.x,t:s.t}}
        }else{
          if(s.x<lo.x)lo={x:s.x,t:s.t}
          if(s.x-lo.x>=minSwing){turns.push({x:lo.x,t:lo.t});dir=1;hi={x:s.x,t:s.t}}
        }
      }
      // Three reversals in a row, inside 450ms; each of their three swings between 6px and about half a cell, and the
      // four extremes they run between inside about one cell.
      for(let k=0;k+2<turns.length;k++){
        if(turns[k+2].t-turns[k].t>windowMs)continue
        const seq=[k?turns[k-1]:start,turns[k],turns[k+1],turns[k+2]]
        if(!seq[0])continue
        let ok=true,xs=[]
        for(let j=0;j<seq.length;j++){
          xs.push(seq[j].x)
          if(j){const a=Math.abs(seq[j].x-seq[j-1].x);if(a<minSwing||a>maxSwing){ok=false;break}}
        }
        if(!ok)continue
        if(Math.max(...xs)-Math.min(...xs)>maxSpan)continue
        return true
      }
      return false
    }
    // A beat after the i-th clip of the cut on the strip: false once it holds two seconds already (or cannot be changed).
    const cutBeatRoom=(cut,i)=>!!cut?.editable&&!!cut.from()[i]&&(cut.from()[i].hold||0)<Math.max(1,Math.round(cut.fps/2))*4
    function cutBeat(cut,i){
      if(!cutBeatRoom(cut,i))return
      cbRecamLeave()
      const one=Math.max(1,Math.round(cut.fps/2)),b=cut.from(),c=b[i],n=Math.min((c.hold||0)+one,one*4)
      cut.edit(b.map((x,k)=>k===i?{...x,hold:n}:x))
      cut.setSel(c.key)
    }
    function useCutDrag({cut,cells,W,many,GAP,view,off,full,picked,seek,held,setPull}){
      const [lifted,setD]=useState(null),[handle,setTrim]=useState(null),[tag,setTag]=useState(null)
      const press=useRef(null),shelf=useRef(null)
      // The middle of each cell, left to right, for where a lifted cell lands. The cells only move when the layout does.
      const mids=React.useMemo(()=>cells.map(c=>c.x+c.w/2),[cells])
      const editable=!!cut?.editable&&cells.length>1&&!!cells[0].s.id
      const identity=i=>({i,key:cells[i].s.id,board:cut.board,revision:cut.revision})
      const stale=[press.current,lifted,handle].some(g=>g&&(!editable||cut.locked||g.board!==cut.board||
        g.revision!==cut.revision||cells[g.i]?.s.id!==g.key))
      // Never compute a landing or a transform from a previous list, even for one render.
      const d=stale?null:lifted,trim=stale?null:handle
      useLayoutEffect(()=>{if(stale)cancel()},[stale])
      const one=Math.max(1,Math.round((cut?.fps||24)/2))
      function lift(p,pop){
        if(press.current!==p)return
        clearTimeout(p.timer);press.current=null
        cut.setPlaying(false)
        cbRecamLeave()
        setD({...identity(p.i),x0:p.x0,x:p.x,off0:off.current,off:off.current,over:false,pop:!!pop})
      }
      function down(e,f0){
        const el=editable&&e.target.closest('.cb-cell')
        if(!el)return false
        const i=+el.dataset.i
        if(!cells[i])return false
        const p={...identity(i),x0:e.clientX,y0:e.clientY,x:e.clientX,f0,w:cells[i].w,samples:[{t:performance.now(),x:e.clientX}],moved:false}
        p.timer=setTimeout(()=>lift(p),holdMs)
        press.current=p
        return true
      }
      function move(e){
        const p=press.current
        if(p){
          p.x=e.clientX
          p.samples.push({t:performance.now(),x:e.clientX})
          // Under 5px the press is still deciding: hold on. Past 5px it is a pull (the strip turns the playhead), and
          // resting after that never lifts; but the sample trail may still turn out to be a shake.
          if(!p.moved){
            if(Math.hypot(e.clientX-p.x0,e.clientY-p.y0)>5){p.moved=true;clearTimeout(p.timer);return 'scrub'}
            return true
          }
          // The cell comes out: the playhead has followed the shake like a pull, so put it back where the press was.
          if(cbShake(p.samples,p.w)){seek(p.f0);lift(p,true);return 'lift'}
          return false
        }
        if(!d)return false
        const over=document.elementFromPoint(e.clientX,e.clientY)?.closest('.cb-shelf')||null
        if(over!==shelf.current){shelf.current?.classList.remove('cb-shelf-over');over?.classList.add('cb-shelf-over');shelf.current=over}
        setD(s=>s&&{...s,x:e.clientX,over:!!over})
        return true
      }
      // Where the lifted cell would land: among the others, after every one whose middle is left of it. The middles are in
      // order, so that count is the first middle not left of the dragged one's, less the dragged cell when it is before it.
      const to=(()=>{
        if(!d)return -1
        if(d.over)return d.i
        const at=d.x-d.x0+d.off-d.off0+cells[d.i].x+cells[d.i].w/2
        let lo=0,hi=mids.length
        while(lo<hi){const mid=(lo+hi)>>1;if(mids[mid]<at)lo=mid+1;else hi=mid}
        return lo-(d.i<lo?1:0)
      })()
      function up(){
        const p=press.current
        if(p){clearTimeout(p.timer);press.current=null;return p.moved?'scrub':'click'}
        if(!d)return false
        shelf.current?.classList.remove('cb-shelf-over');shelf.current=null
        const base=cut.from()
        // Onto the shelf: the cell as it plays (its take, not the director's of that shot), as the strip says (cut.cell).
        if(d.over)cbShelfAdd([cut.cell(d.i)])
        // A move starts his cut (if none was up) on the cell that moved, where it landed: the frame he pressed on is
        // left behind as the frame before this step (undo comes back to it); the drop's cell start is the explicit target.
        else if(to!==d.i){const next=base.slice(),[c]=next.splice(d.i,1);next.splice(to,0,c);cut.edit(next,cutStart(next,to));cut.place(next,to)}
        setD(null)
        return 'drag'
      }
      useLayoutEffect(()=>{
        if(!d||!many)return
        let raf
        const tick=()=>{
          const r=view.current.getBoundingClientRect()
          setD(s=>{
            if(!s)return s
            const v=s.x<r.left+48?-(r.left+48-s.x)/3:s.x>r.right-48?(s.x-r.right+48)/3:0
            return v?{...s,off:limit(s.off+v,0,Math.max(0,full-W))}:s
          })
          raf=requestAnimationFrame(tick)
        }
        raf=requestAnimationFrame(tick)
        return ()=>cancelAnimationFrame(raf)
      },[!!d,many,full,W])
      // While a cell is up: the split root says so (cb-cut-lifting, for the shelf to show itself as a place to drop);
      // Esc puts it back where it was. Landing, cancelling or the strip going away all take the class off.
      useLayoutEffect(()=>{
        if(!d)return
        const root=view.current?.closest('.cb-split-root')
        root?.classList.add('cb-cut-lifting')
        const esc=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel()}}
        window.addEventListener('keydown',esc,true)
        return ()=>{root?.classList.remove('cb-cut-lifting');window.removeEventListener('keydown',esc,true)}
      },[!!d])
      function cancel(){
        const p=press.current
        if(p){clearTimeout(p.timer);press.current=null}
        held.current=false
        shelf.current?.classList.remove('cb-shelf-over');shelf.current=null
        if(handle){setTrim(null);setPull(null);setTag(null);cut.setTrial(null);cut.setGlanced(null)}
        setD(null)
      }
      useEffect(()=>()=>{clearTimeout(press.current?.timer);shelf.current?.classList.remove('cb-shelf-over')},[])
      function shift(i){
        if(!d)return undefined
        if(i===d.i)return 'translateX('+(d.x-d.x0+d.off-d.off0)+'px) scale(1.05) rotate(-4deg)'
        const w=cells[d.i].w+GAP,j=i<d.i?i:i-1
        const dx=(i>d.i?-w:0)+(j>=to?w:0)
        return dx?'translateX('+dx+'px)':undefined
      }
      function trimDown(e,i,side){
        if(e.button)return
        e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId)
        const c=cells[i]
        cut.setPlaying(false);cut.setSel(c.s.id)
        cbRecamLeave()
        const ppf=c.w/Math.max(1,c.s.end-c.s.start)
        setTrim({...identity(i),side,x0:e.clientX,ppf,base:cut.from()});setPull({key:c.s.id,ppf})
      }
      function trimmed(b,i,side,df){
        const clip=b[i],min=Math.min(clip.full,one)
        let a=clip.in,z=clip.out
        if(side<0)a=limit(clip.in+df,0,clip.out-min);else z=limit(clip.out+df,clip.in+min,clip.full)
        return {a,z,next:b.map((c,k)=>k===i?{...c,in:a,out:z}:c)}
      }
      // The same handle from the keyboard: each press is a tenth of a second, and one step he can take back.
      function trimKey(e,i,side){
        const dir=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0
        if(!dir)return
        e.preventDefault();e.stopPropagation()
        const b=cut.from(),{a,z,next}=trimmed(b,i,side,dir*Math.max(1,Math.round(one/5)))
        if(a===b[i].in&&z===b[i].out)return
        cbRecamLeave();cut.edit(next);cut.setSel(b[i].key)
      }
      function trimMove(e){
        if(!trim)return
        const {next,a,z}=trimmed(trim.base,trim.i,trim.side,Math.round((e.clientX-trim.x0)/trim.ppf))
        let at=0
        for(let k=0;k<trim.i;k++)at+=next[k].out-next[k].in+(next[k].hold||0)
        cut.setTrial(next);cut.setGlanced(trim.side<0?at:at+z-a-1);setTag(cutSecs(z-a,cut.fps))
      }
      // Let go: the trim is a step. Taken away (pointer cancelled, Esc): the clip goes back as it was.
      function trimUp(e){
        if(!trim)return
        const changed=e?.type==='pointercancel'||e?.type==='keydown'?null:cut.trial
        setTrim(null);setPull(null);setTag(null);cut.setGlanced(null)
        if(changed&&JSON.stringify(changed)!==JSON.stringify(trim.base))cut.edit(changed);else cut.setTrial(null)
      }
      useEffect(()=>{
        if(!trim)return
        const esc=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();trimUp(e)}}
        window.addEventListener('keydown',esc,true)
        return ()=>window.removeEventListener('keydown',esc,true)
      },[trim])
      const unbeat=i=>{const b=cut.from();cut.edit(b.map((x,k)=>k===i?{...x,hold:0}:x))}
      const holdOf=c=>c.s.clip?.hold||0
      return {d,tag:trim?tag:null,down,move,up,cancel,shift,editable,
        cell(c,i){
          const hold=holdOf(c)
          return hold>0&&h('button',{type:'button',className:'cb-cut-ui cb-cut-hold',disabled:!editable,'aria-label':t('停顿'),
            style:{width:c.w*hold/Math.max(1,c.s.end-c.s.start)+'px'},onClick:()=>unbeat(i)})
        },
        reel(){
          const i=cells.findIndex(c=>c.s.id&&c.s.id===picked)
          if(!editable||i<0||d)return null
          const c=cells[i],right=c.x+c.w-c.w*holdOf(c)/Math.max(1,c.s.end-c.s.start)
          const handle=(side,x)=>h('button',{key:'trim'+side,type:'button',className:'cb-cut-ui cb-cut-trim'+(side>0?' cb-cut-end':'')+(trim?.side===side?' cb-on':''),
            style:{left:x+'px'},'aria-label':t(side<0?'开头':'结尾'),onKeyDown:e=>trimKey(e,i,side),onPointerDown:e=>trimDown(e,i,side),onPointerMove:trimMove,onPointerUp:trimUp,onPointerCancel:trimUp})
          return group(handle(-1,c.x),handle(1,right))
        }
      }
    }
    // ------------------------------------------------------------------ the picked shot (task AD)
    // A press on the strip goes there, as before, and picks that shot: a short row comes up over the film's tools with what is
    // asked of a shot most. 换一种 opens one panel with everything it could be instead (its other takes, 48-takes.js, then the
    // director's samples by look, 45-wall.js), all chosen by picture; 换个角度 (cbRecam, 52-recam.js); 更多 has the rest: split
    // it here, hold its end, 收藏, 多来点 / 少来点, take it out. The × on the row, playing, a press anywhere else or Esc go
    // back; Esc closes the panel or the menu first. The picked shot is always the one under the playhead, so 上一镜 / 下一镜
    // and the arrow keys carry the pick along; a panel that was open closes when the shot changes. Samples that came back open
    // the panel on a press of his own on that shot, once while he is on it; going there any other way only shows the dot.
    const pickWords={'换一种':'Alternatives','这个镜头的其他拍法和小样':'Other takes and samples of this shot','用这个拍法':'Use this take','最新一版':'Latest take',
      '从这里切开':'Split here','结尾多停半秒':'Hold the end half a second','拿掉这个镜头':'Take this shot out','收起':'Close','有新小样':'New samples'}
    Object.assign(en,pickWords)
    Object.assign(zh,Object.fromEntries(Object.keys(pickWords).map(k=>[k,k])))
    Object.assign(paths,{
      brush:'M14 6L19 1Q22 0 22 3L11 16L7 12Z M8 13Q3 12 2 21Q11 21 11 16',
      palette:'M12 2C-1 2 -2 21 11 22C16 22 9 15 16 15C25 15 24 2 12 2Z M6 11h.5 M9 7h.5 M14 6h.5 M18 10h.5',
      dusk:'M2 18H22 M5 21H19 M6 15A6 6 0 0 1 18 15 M12 2V5 M3 6L5 8 M21 6L19 8 M1 13H3 M21 13H23',
      wave:'M2 10v4 M6 6v12 M10 2v20 M14 7v10 M18 5v14 M22 10v4',
      cube:'M12 2L21 7V17L12 22L3 17V7Z M3 7L12 12L21 7 M12 12V22',
      thumb:'M7 10v10M7 10l4-6.5c1.2 0 2 .9 1.8 2.1L12.3 9h5.4c1.3 0 2.2 1.2 1.9 2.4l-1.6 6.6c-.2.9-1 1.5-1.9 1.5H7',
      snip:'M12 3v3M12 10.5v3M12 18v3M8 7H4v10h4M16 7h4v10h-4',takeout:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
      hear:'M7 4L20 12L7 20Z',hush:'M9 6V18 M15 6V18'
    })
    paths.thumbless=paths.thumb
    // The looks on the row, the icon each one wears, and the words the director may file a set of samples under.
    const LOOKS=[['画风','brush',/画风|风格|画法|style/i],['色调','palette',/色调|颜色|色彩|调色|colou?r|tone/i],
      ['时间','dusk',/时间|时段|时辰|天色|光线|time/i],['声音','wave',/声|音|乐|sound|music|audio/i]]
    const lookOf=kind=>LOOKS.find(([,,words])=>words.test(kind||''))?.[0]||null
    const focusSoon=sel=>requestAnimationFrame(()=>requestAnimationFrame(()=>document.querySelector(sel)?.focus({preventScroll:true})))
    function usePick(o){
      const {shot,playing,blocked,label,id,frame}=o
      // open: which part of the panel is up and for which shot. want: that shot is on its way under the playhead.
      const [on,setOn]=useState(false),[open,setOpen]=useState(null),[menu,setMenu]=useState(false)
      const s=on&&!blocked&&shot?shot:null
      const off=()=>{setOn(false);setOpen(null);setMenu(false)}
      useEffect(()=>{if(playing||blocked)off()},[playing,blocked])
      useEffect(off,[label,id])
      const tab=s&&open?.shot===s.id?open.tab:null,show=next=>setOpen(next&&s?{shot:s.id,tab:next}:null)
      const takes=useTakes({...o,shot:s,open:tab===TAKES,close:off})
      const wall=useWall({...o,shot:s,open:tab===TAKES?null:tab})
      // Every shot starts closed: pick() below opens the panel for a press of his own.
      useEffect(()=>{
        setMenu(false)
        setOpen(x=>x&&x.shot===s?.id?{shot:x.shot,tab:x.tab}:x?.want?x:null)
      },[s?.id])
      // The shot whose panel has been up since he came to it: closed, it does not come up again by itself while he is there.
      const seen=useRef(null)
      useEffect(()=>{seen.current=null},[shot?.id,label,id])
      useEffect(()=>{if(tab)seen.current=s.id},[tab])
      // The row floats in the band between the picture and the tools; where the picture leaves no such band (a wide board, an
      // upright film, the film made big) it stands in line with the tools instead, never over the picture.
      const [inline,setInline]=useState(false)
      useLayoutEffect(()=>{
        const under=s&&document.querySelector('.cb-screen>.cb-under'),stage=under&&document.querySelector('.cb-screen>.cb-stage')
        if(!stage)return
        const fit=()=>setInline(under.getBoundingClientRect().top-stage.getBoundingClientRect().bottom<44)
        const seen=new ResizeObserver(fit)
        fit();seen.observe(stage);seen.observe(stage.parentElement)
        return ()=>seen.disconnect()
      },[!!s,label,id])
      const react=useReact({...o,shot:s})
      const mark=useMarks(o)
      const keep=useShelfHere(o,s)
      const up=!!tab
      useEffect(()=>{
        if(!up&&!menu)return
        const esc=e=>{
          if(e.key!=='Escape'||e.isComposing||e.target.closest?.('input,textarea,[contenteditable]'))return
          e.preventDefault();e.stopPropagation()
          if(menu)setMenu(false);else setOpen(null)
          focusSoon('.cb-pick-bar [data-act="'+(menu?'pick-more':'pick-open')+'"]')
        }
        const away=e=>{if(menu&&!e.target.closest?.('.cb-pick-more'))setMenu(false)}
        document.addEventListener('keydown',esc,true)
        document.addEventListener('pointerdown',away,true)
        return ()=>{document.removeEventListener('keydown',esc,true);document.removeEventListener('pointerdown',away,true)}
      },[up,menu])
      const reveal=()=>{cbRecamLeave();show(wall.readyFor(s.id)||(takes.any()?TAKES:LOOKS[0][0]));focusSoon('.cb-pick-tabs .cb-on')}
      // From the keyboard he goes on where he was: on the strip once the row is gone, else on 更多.
      const leave=e=>{off();if(!e?.detail)focusSoon('.cb-view .cb-film')}
      const escRow=e=>{
        if(e.key!=='Escape'||menu||e.nativeEvent.isComposing)return
        e.preventDefault();e.stopPropagation();leave()
      }
      function more(){
        const ct=cutNow.ct,here=cbCutHere(),i=ct?.editable?here.index:-1,list=i<0?[]:ct.from()
        const item=(glyph,name,act,props={})=>btn(group(icon(glyph),span('',t(name))),e=>{setMenu(false);act();if(!e.detail)focusSoon(props['data-act']==='shot-out'?'.cb-view .cb-film':'.cb-pick-bar [data-act="pick-more"]')},'cb-pick-item'+(props['aria-pressed']?' cb-on':''),{key:name,...props})
        // Left: what is done to the shot. Right: what he thinks of it. The arrow keys go through them, not through the film.
        const walk=e=>{
          const step={ArrowDown:1,ArrowUp:-1,ArrowRight:3,ArrowLeft:-3}[e.key]
          if(!step)return
          e.preventDefault();e.stopPropagation()
          const all=[...e.currentTarget.querySelectorAll('button')],n=all.length,from=all.indexOf(document.activeElement)
          for(let k=1;k<=n;k++){const x=all[(((from+step*k)%n)+n)%n];if(!x.disabled)return x.focus({preventScroll:true})}
        }
        return h('div',{className:'cb-pick-menu',onKeyDown:walk},
          item('snip','从这里切开',()=>cutSplit(ct,frame),{'data-act':'shot-split',disabled:i<0||!cutSplitAt(list,i,cutFrontFrame(ct,frame),ct.fps,'')}),
          item('hush','结尾多停半秒',()=>cutBeat(ct,i),{'data-act':'shot-hold',disabled:!cutBeatRoom(ct,i)}),
          item('takeout','拿掉这个镜头',()=>{if(cutRemove(ct))off()},{'data-act':'shot-out',disabled:list.length<2}),
          keep&&React.cloneElement(keep,{key:'shelf',className:'cb-pick-item','data-tip':undefined,onClick:e=>{keep.props.onClick(e);setMenu(false)}}),
          item('thumb','多来点',()=>react.set('more'),{'aria-pressed':react.value==='more',title:t('喜欢这个镜头：以后多来点这样的')}),
          item('thumbless','少来点',()=>react.set('less'),{'aria-pressed':react.value==='less',title:t('不喜欢这个镜头：以后少来点这样的')}))
      }
      function panel(){
        const any=takes.any(),at=tab===TAKES&&!any?null:tab,ready=wall.readyAll(s.id)
        if(!at)return null
        const {act,body}=at===TAKES?takes.part():wall.part()
        const key=(name,glyph)=>btn(group(icon(glyph),t(name),name!==at&&ready.includes(name)&&h('i',{className:'cb-pick-dot',role:'img','aria-label':t('有新小样')})),()=>show(name),at===name?'cb-on':'',{key:name,'aria-pressed':at===name,'data-look':name})
        return h('div',{className:'cb-pick-box',role:'group','aria-label':t('换一种')},
          div('cb-pick-top',div('cb-group cb-pick-tabs',any&&key(TAKES,'takes'),LOOKS.map(([name,glyph])=>key(name,glyph))),span('cb-grow'),act,
            btn(icon('close'),()=>{setOpen(null);focusSoon('.cb-pick-bar [data-act="pick-open"]')},'cb-tool cb-pick-x',{'aria-label':t('收起'),title:t('收起')})),
          body)
      }
      return {
        on:!!s,id:s?.id||null,off,
        // tab: open the panel there; keys: it came from the keyboard, which goes on in what opens; shotId: the shot he pressed,
        // which the playhead may only just be on its way to (none when he pulled the playhead along the strip instead).
        pick(tab,keys,shotId){
          if(blocked)return
          setOn(true)
          const of=shotId||shot?.id,to=tab||(keys||shotId)&&seen.current!==of&&wall.readyFor(of)
          if(to){cbRecamLeave();setOpen({shot:of,tab:to,want:of!==s?.id})}
          if(keys)focusSoon(to?'.cb-pick-tabs .cb-on':'.cb-pick-bar button')
        },
        // A click on the picture: while playing it leaves a red dot there; with a shot picked it closes the panel, then goes
        // back to the whole film.
        press(){
          if(playing)return mark.leave()
          if(tab){setOpen(null);return true}
          if(s){off();return true}
          return false
        },
        away(e){if(s&&!e.target.closest('.cb-tools,.cb-pick-box,.cb-film,.cb-over,.cb-transport,.cb-frame,.cb-head'))off()},
        row:()=>!tab&&div('cb-tools cb-pick-row'+(inline?' cb-pick-in':''),h('div',{className:'cb-pick-bar',onKeyDown:escRow},
          div('cb-group',
            btn(group(icon('takes'),t('换一种'),!!wall.readyAll(s.id).length&&h('i',{className:'cb-pick-dot',role:'img','aria-label':t('有新小样')})),reveal,'',{'data-act':'pick-open','aria-expanded':false,'data-tip':t('这个镜头的其他拍法和小样'),'data-tip-at':'right'}),
            typeof cbRecam==='function'&&cbCutHere().plain&&btn(group(icon('cube'),t('换个角度')),()=>cbRecam(s),'',{'data-act':'pick-angle','data-tip':t('拖一拖，换个机位看这个镜头')}),
            div('cb-pick-more',btn(group(icon('more'),t('更多')),e=>{setMenu(!menu);if(!menu&&!e.detail)focusSoon('.cb-pick-menu button:not(:disabled)')},menu?'cb-on':'',{'data-act':'pick-more','aria-expanded':menu}),menu&&more())),
          btn(icon('close'),leave,'cb-tool cb-pick-x',{'aria-label':t('不选这个镜头了'),'data-tip':t('不选这个镜头了')}))),
        // Read while the board is drawn, after his cut (42-cut.js) has said what is in front of him this time.
        get wall(){return tab?panel():null},
        get cover(){return s?tab===TAKES?takes.cover:wall.cover:null},
        // What a cell on the strip carries at its bottom left: his 多来点 / 少来点, a check where he chose a sample, the turning
        // ring while the director makes a set he asked for, the look's icon when a set came back he has not opened yet.
        stamp(shotId){
          const r=react.of(shotId),chosen=wall.chosenOn(shotId),busy=wall.busyOn(shotId),ready=!busy&&wall.readyOn(shotId)
          if(!r&&!chosen&&!busy&&!ready)return null
          const says=text=>({title:t(text),'aria-label':t(text),role:'img'})
          return span('cb-pick-stamps',r&&h('span',{className:'cb-pick-stamp',...says(r==='more'?'你说过：这个镜头多来点':'你说过：这个镜头少来点')},icon(r==='more'?'thumb':'thumbless')),
            chosen&&h('span',{className:'cb-pick-stamp',...says('你给这个镜头挑过小样')},icon('check')),
            busy&&h('span',{className:'cb-pick-stamp cb-pick-wait',...says('导演正在给这个镜头出小样')}),
            ready&&h('span',{className:'cb-pick-stamp cb-pick-ready',...says('导演出的小样到了，点这个镜头去挑')},icon(LOOKS.find(l=>l[0]===ready)?.[1]||'check')))
        },
        pins:mark.pins
      }
    }
    STYLES.push(`
 .cb-view .cb-icon-thumbless{transform:scaleY(-1)}
 .cb-view .cb-cell.pick::before{opacity:0}
 .cb-view .cb-cell.pick::after{content:'';position:absolute;inset:0;z-index:2;border-radius:inherit;box-shadow:inset 0 0 0 3px var(--accent)}
 .cb-pick-stamps{position:absolute;z-index:3;left:6px;bottom:6px;display:flex;gap:4px}
 .cb-pick-stamp{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--raise);color:var(--ink);animation:cb-pop 200ms var(--curve)}
 .cb-pick-stamp svg{width:14px;height:14px}
 .cb-pick-stamp.cb-pick-ready{color:var(--lamp)}
 .cb-pick-wait::after{content:'';width:10px;height:10px;border:2px solid var(--dim);border-top-color:var(--ink);border-radius:50%;animation:cb-pick-turn 1s linear infinite}
 @keyframes cb-pick-turn{to{transform:rotate(360deg)}}
 .cb-pick-bar{display:flex;align-items:center;gap:8px}
 /* In line: the film's own tools keep their place where there is width for both, else all but 圈一下 give way while a shot
    is picked: it is what he came for, and it stays first. 撤销 comes after the row, so nothing moves when it does. */
 .cb-under:has(>.cb-pick-in){display:flex;flex-direction:row;flex-wrap:wrap;gap:0 8px;padding-inline:16px}
 .cb-under:has(>.cb-pick-in)>.cb-tools{display:contents}
 .cb-under:has(>.cb-pick-in)>.cb-tools>.cb-grow{display:none}
 .cb-under:has(>.cb-pick-in) .cb-pick-bar{order:1;height:44px}
 .cb-under:has(>.cb-pick-in) .cb-undo{order:2}
 .cb-view .cb-under:has(>.cb-pick-in)>.cb-turn-row{order:3;flex:1 1 0;min-width:0;padding:0}
 @container (width < 1000px){
  .cb-under:has(>.cb-pick-in)>.cb-tools:not(.cb-pick-in)>:not(.cb-undo,:has(.cb-pen)){display:none}
  .cb-under:has(>.cb-pick-in)>.cb-tools:not(.cb-pick-in)>.cb-group>:not(.cb-pen){display:none}
 }
 /* 圈一下, the row, 撤销 and what is not sent stay on one line, or the picture would give up a line's height: the shot's
    own three stand closer, then go by their words alone. */
 @container (width < 800px){.cb-view .cb-pick-in .cb-pick-bar>.cb-group>button,.cb-view .cb-pick-in .cb-pick-more>button{padding:0 8px}}
 @container ((width < 590px) or (680px <= width < 800px)){.cb-pick-in .cb-pick-bar>.cb-group>button>svg,.cb-pick-in .cb-pick-more>button>svg{display:none}}
 @container (width < 480px){.cb-under:has(>.cb-pick-in) .cb-pen svg{display:none}}
 @container (width < 680px){.cb-under:has(>.cb-pick-in){row-gap:8px}.cb-view .cb-under:has(>.cb-pick-in)>.cb-turn-row{flex-basis:100%}}
 .cb-view .cb-pick-x{flex:none;border-radius:50%;background:var(--raise);color:var(--sub)}
 .cb-view .cb-pick-x:hover{background:var(--raise-2);color:var(--ink)}
 .cb-under:has(.cb-pick-menu){z-index:9}
 .cb-view:has(.cb-recam) .cb-pick-bar [data-act="pick-angle"]{background-color:var(--tint);color:var(--blue)}
 .cb-pick-bar,.cb-pick-more{position:relative}
 /* It opens down over the tools and the strip, never up over the picture. */
 .cb-pick-menu{position:absolute;z-index:1;top:calc(100% + 4px);left:0;display:grid;grid:repeat(3,44px) / auto-flow max-content;width:max-content;padding:4px;border-radius:12px;background:var(--raise-2);
  box-shadow:var(--shadow);animation:cb-arrive 160ms var(--curve)}
 .cb-view .cb-pick-menu .cb-pick-item{display:flex;justify-content:flex-start;width:100%;height:44px;padding:0 16px 0 12px;gap:8px;border-radius:8px;font-size:14px;color:var(--ink);white-space:nowrap}
 .cb-view .cb-pick-menu .cb-pick-item:not(:disabled,.cb-on):hover{background:color-mix(in oklab,var(--ink) 10%,transparent)}
 @container (width < 600px){.cb-pick-more{position:static}}
`)
    // ------------------------------------------------------------------ the sample wall (task AD)
    // 画风, 色调, 时间 or 声音 on a picked shot. Looking and settling are two things (UX-PLAN-1220).
    // No set for it yet: the place under the row says so and offers 「让导演出小样」; only that press puts the ask into the
    // composer (the director answers with clapperboard_samples), and the place says 记下了，还没发给导演. Once it went out
    // with his message the shot shows it is being made and he can go on with anything else.
    // A set back: its samples lie in the panel 换一种 opens (44-pick.js), beside the shot's other takes (48-takes.js), and all
    // of them are chosen one way: a press only shows it over the picture (his eyes check it), the one solid button settles
    // it. Here that is 「用这个样子」: its note goes into the composer and the picture says so. Two at most: the director
    // takes the middle of the two.
    // A draft note thrown away elsewhere on the page (意见) may have been a wall's choice: Host has cleared that wall by
    // then. The wall that note belonged to shows nothing chosen at once (so the next press is that one sample, not
    // "between" it and the one thrown away), and the walls are read again. Nothing is cleared when the answer comes:
    // a choice he made meanwhile stays.
    const wallAsk=new Set()
    // Only delivered asks survive reload. Queued asks and drafts are never delivery receipts.
    const wallRequests=new Map(),wallReceiptKey='cb-wall-sent'
    try{
      for(const a of JSON.parse(sessionStorage.getItem(wallReceiptKey)||'[]'))if(a?.sent&&a.film&&a.key&&a.id)wallRequests.set(a.film+'|'+a.key,a)
    }catch{}
    function saveWallReceipts(){
      try{sessionStorage.setItem(wallReceiptKey,JSON.stringify([...wallRequests.values()].filter(a=>a.sent)))}catch{}
    }
    function askWent(source){
      return typeof chipWent==='function'?chipWent(source):chipSent(source)?'sent':''
    }
    function askSent(a){
      if(!a.sent){a.sent=true;saveWallReceipts()}
      return {id:a.id,sent:true}
    }
    function rememberAsk(r){
      const key=r.shot+'|'+r.what+'|'+r.version
      const k=r.film+'|'+key
      if(!wallRequests.get(k)?.sent)wallRequests.set(k,{film:r.film,key,id:r.id})
      return key
    }
    function wallNoteGone(note){wallAsk.forEach(fn=>fn(note))}
    function useSamples(film,polling,patch,root){
      const [list,set]=useState([]),ticket=useRef(0)
      patch.current=(id,picked,note)=>{
        ++ticket.current // Don't let an earlier GET undo the pick receipt.
        set(rows=>rows.map(w=>w.id!==id?w:{...w,picked,noteId:note?.id||null,rev:note?.rev||0}))
      }
      useEffect(()=>{
        let live=true
        const load=()=>{
          const t=++ticket.current
          return request('samples',{film}).then(x=>{if(live&&t===ticket.current&&Array.isArray(x))set(prev=>JSON.stringify(prev)===JSON.stringify(x)?prev:x)},()=>{})
        }
        load()
        const timer=setInterval(()=>{if(!document.hidden&&root.current?.offsetWidth)load()},polling?4000:10000)
        const again=()=>{load()}
        wallAsk.add(again)
        return ()=>{live=false;clearInterval(timer);wallAsk.delete(again)}
      },[film,polling])
      return list
    }
    // A choice on a wall as its chip, under the wall's key (wall:<film>:<set>): the one builder for a choice just made here
    // and for one added back from 意见 (70-viewer.js), so clearing the wall or choosing again later finds it either way.
    function wallKey(film,wall){return 'wall:'+film+':'+wall}
    function wallChip(film,wall,picks,note,caption){
      const see=picks.map(n=>wall.items[n]?.type==='image'?rel('sample.media',{film,id:wall.id,n}):rel('thumb',{film,version:wall.version,shot:wall.shot}))
      return {key:wallKey(film,wall.id),r:{kind:'note',film,id:note.id,rev:note.rev??wall.rev??0,version:wall.version,shot:wall.shot,caption:caption||'',words:note.comment,see},
        label:picks.map(n=>wall.items[n]?.label).join(' + ')}
    }
    function useWall({id,label,shot,open,setOpen,sid,root,fail,setOffer}){
      // Asks he made here: `shot|look|cut` → {id, sent, gone}. Sent = its chip went out with a message (seen in the
      // conversation, 30-chat); gone = it left the composer any other way, by his hand: as if never asked. Asks still in the
      // composer are found there again when the film comes back.
      const [asks,setAsks]=useState(()=>{
        const out={}
        for(const c of chipList(sid))if(c.r?.kind==='ask'&&c.r.film===id)out[rememberAsk(c.r)]={id:c.r.id,sent:false}
        for(const a of wallRequests.values())if(a.film===id){
          const source='clapperboard-ask:'+a.id
          const state=askWent(source)
          if(a.sent||state==='sent')out[a.key]=askSent(a)
          else if(state==='queued')out[a.key]={id:a.id,sent:false,queued:true}
        }
        return out
      }),[local,setLocal]=useState({})
      const chain=useRef(Promise.resolve()),patch=useRef(),queued=useRef(new Map())
      const pending=Object.values(asks).some(a=>!a.sent&&!a.gone),waiting=Object.values(asks).some(a=>a.sent)
      const list=useSamples(id,pending||waiting||!!open,patch,root)
      // Hidden notes lose their tick immediately. Read again after deletion or restore settles.
      useThings(e=>{
        if(e.film!==id||e.type==='busy')return
        if(e.type==='back'||e.type==='chips'){
          // Restore (or cold draft hydration) may happen after the disappearance check.
          for(const {r} of chipList(sid))if(r?.kind==='ask'&&r.film===id){
            const k=rememberAsk(r)
            setAsks(all=>all[k]?.sent||all[k]?.id===r.id&&!all[k].gone&&!all[k].queued?all:{...all,[k]:{id:r.id,sent:false}})
          }
        }
        if(e.type==='sent'||e.type==='unsent'||e.type==='queued'){
          for(const a of wallRequests.values())if(a.film===id&&e.sources?.includes('clapperboard-ask:'+a.id)){
            // Old hosts used 'sent' for native queue acceptance. Wait for the message there.
            if(e.type==='sent'&&typeof chipWent!=='function'&&!chipSent('clapperboard-ask:'+a.id))continue
            const state=e.type==='sent'?askSent(a):{id:a.id,queued:e.type==='queued',gone:e.type==='unsent'}
            setAsks(all=>({...all,[a.key]:state}))
            setOffer(x=>x?.id==='ask'+a.id?null:x)
          }
        }
        if(e.type==='chips')return
        if(e.type!=='gone')wallNoteGone('')
      },true)
      const keyOf=(s,look)=>s+'|'+look+'|'+label
      const askKey=(s,look)=>'ask:'+id+':'+label+':'+s+':'+look
      // Like takeFrom, sample ownership follows the stable shot id, never its position in a cut.
      const mine=shotId=>list.filter(x=>x.shot===shotId).sort((a,b)=>String(b.at).localeCompare(String(a.at)))
      const find=(s,look)=>mine(s).find(w=>lookOf(w.kind)===look)||null
      const picksOf=w=>local[w.id]??(w.noteId&&noteHidden(w.noteId)?[]:w.picked??[])
      useEffect(()=>{
        if(!pending)return
        const timer=setInterval(()=>setAsks(all=>{
          let next=null
          for(const [k,a] of Object.entries(all))if(!a.sent&&!a.gone&&!chipIn(sid,'clapperboard-ask:'+a.id)){
            const state=askWent('clapperboard-ask:'+a.id),record=wallRequests.get(id+'|'+k)
            if(state==='queued'&&a.queued)continue
            (next||={...all})[k]=state==='sent'&&record?.id===a.id?askSent(record):{id:a.id,queued:state==='queued',gone:!state}
            // Out of the composer: nothing left to take back.
            setOffer(x=>x?.id==='ask'+a.id?null:x)
          }
          return next||all
        }),700)
        return ()=>clearInterval(timer)
      },[pending,sid])
      // His message showing up after the chip left still makes it sent.
      useEffect(()=>onChipSent(source=>setAsks(all=>{
        let next=null
        for(const [k,a] of Object.entries(all))if(!a.sent&&source==='clapperboard-ask:'+a.id&&askWent(source)==='sent'){
          const record=wallRequests.get(id+'|'+k)
          if(record?.id===a.id)(next||={...all})[k]=askSent(record)
        }
        return next||all
      })),[])
      useEffect(()=>{
        setAsks(all=>{
          let next=null
          for(const k of Object.keys(all)){const [s,look]=k.split('|');if(find(s,look)){
            if(wallRequests.get(id+'|'+k)?.id===all[k].id){wallRequests.delete(id+'|'+k);saveWallReceipts()}
            delete (next||={...all})[k]
          }}
          return next||all
        })
      },[list,asks,id])
      const requestFor=(s,look)=>Object.entries(asks).find(([k,a])=>!a.gone&&k.startsWith(s+'|'+look+'|'))?.[1]||asks[keyOf(s,look)]
      const s=shot,w=s&&open?find(s.id,open):null,asked=s&&open?requestFor(s.id,open):null,chosen=w?picksOf(w):[]
      function ask(look){
        const k=keyOf(s.id,look),old=requestFor(s.id,look),key=askKey(s.id,look)
        if(find(s.id,look)||old&&!old.gone||chipAt(sid,key))return
        const r={kind:'ask',id:'a'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),film:id,version:label,shot:s.id,
          caption:s.caption||'',what:look,see:[rel('thumb',{film:id,version:label,shot:s.id})]}
        try{putChip(sid,key,r,t(look))}catch(e){return fail(e)}
        rememberAsk(r)
        setAsks(all=>({...all,[k]:{id:r.id,sent:false}}))
        setOffer({id:'ask'+r.id,kind:'ask',source:'clapperboard-ask:'+r.id,act:()=>unask(r.id,k)})
      }
      async function unask(askId,k){
        try{await removeThing(id,'clapperboard-ask:'+askId)}catch(e){return fail(e)}
        setAsks(all=>{const next={...all};if(!next[k]?.sent)delete next[k];return next})
      }
      // A press on a sample: over the picture, or away again.
      function toggle(n){setPeek(peek===n?null:n)}
      // The sample he is looking at over the picture (not settled), and where 用这个样子 was last pressed.
      const [peek,setPeek]=useState(null),[toldAt,setToldAt]=useState(null)
      useEffect(()=>{setPeek(null);setToldAt(null)},[s?.id,open,label])
      // One change at a time, in the order he made them. A new choice replaces the last one (the host swaps its unsent
      // note); its chip takes the old chip's place in the composer, found there by the set (wall:<film>:<set>), so after
      // another film and back too. Nothing chosen any more is `picks: []`: the host drops the unsent note and its chip
      // goes; once it went out with a message (409 already_sent) the choice stays as it was. Anything failing puts the wall
      // and the composer back to what the host has.
      const run=fn=>{chain.current=chain.current.then(fn).catch(e=>fail(e))}
      function apply(wall,caption,picks,expected,done){
        // A rapid second click follows our own receipt, never a newer poll from someone else's page.
        const prev=queued.current.get(wall.id),op={picks}
        queued.current.set(wall.id,op)
        setLocal(m=>({...m,[wall.id]:picks}))
        run(async()=>{
          try{
            if(prev&&prev.receipt===undefined)return
            await swapChip(sid,wallKey(id,wall.id),async()=>{
              const {note}=await post('sample.pick',{film:id,id:wall.id,picks,expected:prev?prev.receipt:expected})
              op.receipt=note?{id:note.id,rev:note.rev||0}:null
              patch.current(wall.id,picks,note)
              return note?wallChip(id,wall,picks,note,caption):null
            },fail)
            if(queued.current.get(wall.id)===op)done?.(op.receipt)
          }catch(e){wallNoteGone('');if(e.code!=='already_sent')throw e}
          finally{
            if(queued.current.get(wall.id)===op){
              queued.current.delete(wall.id)
              setLocal(m=>{const next={...m};delete next[wall.id];return next})
            }
          }
        })
      }
      function choose(n){
        const wall=w,caption=s.caption||'',before=queued.current.get(w.id)?.picks??chosen,after=before.includes(n)?before.filter(x=>x!==n):[...before.slice(-1),n]
        const expected=wall.noteId&&!noteHidden(wall.noteId)?{id:wall.noteId,rev:wall.rev||0}:null
        setOffer(x=>x?.kind==='wall'?null:x)
        apply(wall,caption,after,expected,receipt=>{
          if(after.includes(n))setToldAt({id:Date.now(),wall:wall.id,n})
          setOffer({id:'wall'+performance.now(),kind:'wall',source:receipt&&!before.length?'clapperboard-note:'+receipt.id:'',act:()=>apply(wall,caption,before,receipt)})
        })
      }
      const media=(wall,n)=>url('sample.media',{film:id,id:wall.id,n})
      const visual=(wall,n,className)=>wall.items[n]?.type==='video'?
        h('video',{key:n,className,src:media(wall,n),muted:true,loop:true,autoPlay:true,playsInline:true}):
        h('img',{key:n,className,src:media(wall,n),alt:'',draggable:false})
      const one=w&&peek!=null&&w.items[peek]?peek:null
      // 原位那句话从这件事现在真到哪了现算（19-said.js useThingLive）：发出去了就退，删了再恢复就回来。
      const wallAt=useThingLive(sid,{key:w?wallKey(id,w.id):''}),askAt=useThingLive(sid,{source:asked&&!asked.sent?'clapperboard-ask:'+asked.id:''})
      const used=one!=null&&chosen.includes(one),fresh=used&&toldAt&&toldAt.wall===w.id&&toldAt.n===one
      // What the panel shows for this look: the samples and the button that settles the one he is looking at, or where the
      // set he asked for has got to, or the offer to ask for one.
      function part(){
        if(w){
          const origin=w.version!==label&&w.versionNumber?t('在第 {n} 版时出的').replace('{n}',w.versionNumber):''
          return {act:group(origin&&span('cb-pick-origin',origin),one!=null&&(used?btn(t('不用这个了'),()=>choose(one),'cb-pick-drop',{'data-act':'wall-unuse'}):
              btn(t(chosen.length?'也用这个样子':'用这个样子'),()=>choose(one),'cb-primary cb-pick-use',{'data-act':'wall-use',...(chosen.length?{title:t('最多选两张，导演会取中间')}:{})}))),
            body:pickWall(w.items.map((item,n)=>{
              const on=chosen.includes(n),up=one===n,look=()=>toggle(n)
              return item.type==='audio'?h(SoundTile,{key:n,src:media(w,n),name:item.label,on,up,seed:n,pick:look}):
                h(PickTile,{key:n,on,up,name:item.label,pick:look},visual(w,n))
            }))}
        }
        if(asked?.sent)return {body:div('cb-pick-none',span('cb-pick-spin'),span('cb-pick-ask',t('已发，等导演出小样')))}
        // No set yet: nothing goes anywhere until he asks for it.
        const told=asked&&(askAt==='unsent'||askAt==='queued'||!asked.gone&&askAt==='sent')
        return {body:div('cb-pick-none',told?group(h(SaidLive,{at:askAt}),askAt==='unsent'&&btn(t('撤销'),()=>unask(asked.id,keyOf(s.id,open)),'cb-pick-drop',{'data-act':'wall-unask'})):group(
          span('cb-pick-ask',t('这个镜头还没有{look}小样。让导演出几个给你挑？').replace('{look}',t(open))),
          btn(t('让导演出小样'),()=>ask(open),'cb-primary cb-pick-use',{'data-act':'wall-ask'})))}
      }
      // Over the picture: the sample he is looking at, and that it does not count yet (or that it was noted, once it does);
      // else what he settled (one as it is, two as the first with the second laid over at half).
      const say=one==null?null:used?fresh&&(wallAt==='unsent'||wallAt==='queued')?h(SaidLive,{key:toldAt.id,at:wallAt}):t('已经用了「{name}」').replace('{name}',w.items[one].label):
        w.items[one].type==='audio'?t('正在听「{name}」，还没算数。').replace('{name}',w.items[one].label):t('只是看看，还没算数')
      const over=one!=null?w.items[one].type!=='audio'&&h('div',{className:'cb-pick-cover','aria-hidden':true,key:w.id+':peek'+one},visual(w,one,'')):
        w&&chosen.length>0&&w.items[chosen[0]]?.type!=='audio'&&
        h('div',{className:'cb-pick-cover','aria-hidden':true,key:w.id+':'+chosen.join('+')},chosen.slice(0,2).map((n,i)=>visual(w,n,i?'cb-pick-blend':'')))
      const cover=over||say?group(over,say&&pickNote(say)):null
      // Per look only the newest set on the shot counts: a set the director made again after his choice is new again.
      const latest=shotId=>{
        const seen=new Set()
        return mine(shotId).filter(x=>{const k=lookOf(x.kind);if(!k||seen.has(k))return false;seen.add(k);return true})
      }
      const readyFor=shotId=>{const x=latest(shotId).find(x=>!picksOf(x).length);return x?lookOf(x.kind):null}
      return {part,cover,readyFor,readyAll:shotId=>latest(shotId).filter(x=>!picksOf(x).length).map(x=>lookOf(x.kind)),
        chosenOn:shotId=>latest(shotId).some(x=>picksOf(x).length>0),
        busyOn:shotId=>Object.entries(asks).some(([k,a])=>a.sent&&k.startsWith(shotId+'|')),
        readyOn:shotId=>{const x=latest(shotId).find(x=>!picksOf(x).length&&!(s?.id===shotId&&open===lookOf(x.kind)));return x?lookOf(x.kind):null}}
    }
    // One thing to choose by its picture, a take or a sample alike: the picture with its name under it. White ring: he is
    // looking at it, nothing is set; blue ring and tick: in use. The picture's own look is .cb-choose (65-try-screen.js).
    function PickTile({on,up,name,pick,children}){
      return h('div',{className:'cb-pick-tile'+(on?' on':'')+(up?' up':''),onClick:pick},
        h('button',{type:'button',className:'cb-choose','aria-pressed':!!on,'aria-current':up||undefined,'aria-label':name},children,on&&span('cb-choose-on',icon('check'))),
        span('cb-pick-name',name))
    }
    const pickWall=tiles=>h('div',{className:'cb-pick-wall',style:{'--n':tiles.length}},tiles)
    const pickNote=say=>h('div',{className:'cb-pick-peek',key:'note'},say)
    // A sound sample: a play button and its waveform to hear it, its name to choose it.
    function SoundTile({src,name,on,up,seed,pick}){
      const audio=useRef(),[playing,set]=useState(false)
      function hear(){
        const el=audio.current
        if(!el.paused)return el.pause()
        for(const other of el.closest('.cb-pick-wall').querySelectorAll('audio'))if(other!==el)other.pause()
        el.currentTime=0
        el.play().catch(()=>set(false))
      }
      useEffect(()=>()=>audio.current?.pause(),[])
      const bars=Array.from({length:28},(_,j)=>h('i',{key:j,style:{height:10+Math.abs(Math.sin(j*.38+seed)*Math.cos(j*2+seed))*88+'%',animationDelay:-j*.08+'s'}}))
      return div('cb-pick-tile cb-pick-sound'+(on?' on':'')+(up?' up':'')+(playing?' sounding':''),
        div('cb-pick-hear',btn(icon(playing?'hush':'hear'),hear,'cb-pick-play',{'aria-label':t(playing?'暂停':'播放')}),span('cb-pick-wave',bars)),
        btn(group(on&&icon('check'),span('',name)),pick,'cb-pick-name',{'aria-pressed':!!up}),
        h('audio',{ref:audio,src,preload:'none',onPlay:()=>set(true),onPause:()=>set(false),onEnded:()=>set(false)}))
    }
    STYLES.push(`
 .cb-screen:has(>.cb-pick-box)>.cb-under{anchor-name:--cb-pick-head}
 .cb-screen:has(>.cb-pick-box)>.cb-stage{anchor-name:--cb-pick-stage}
 .cb-view:has(.cb-pick-box) .cb-strip{anchor-name:--cb-pick-foot}
 /* The panel lies over the tools and the strip, from the picked shot's row to the strip's foot: the same place and size
    whatever is in it, never over the picture, and nothing under it moves. Where the picture comes down to the tools (an
    upright film, the film made big) it starts at the picture's foot and takes the transport's row too. */
 .cb-view .cb-pick-box{position:absolute;z-index:4;left:16px;right:16px;top:max(anchor(--cb-pick-head top) - 44px,anchor(--cb-pick-stage bottom) + 8px);bottom:anchor(--cb-pick-foot bottom);
  /* No taller than three pictures across make it (96 is all that is not picture, 68 what is beside them), on the strip's foot. */
  max-height:calc(96px + (100cqw - 68px) / 3 / var(--ar,1.7778));margin-top:auto;
  display:flex;flex-direction:column;gap:8px;padding:8px;border-radius:16px;background:var(--raise);animation:cb-pick-show 160ms var(--curve)}
 .cb-view:is(.cb-tall,.cb-big) .cb-pick-box{bottom:8px}
 .cb-view:has(.cb-pick-box) :is(.cb-under,.cb-strip),.cb-view:is(.cb-tall,.cb-big):has(.cb-pick-box) .cb-transport{visibility:hidden}
 .cb-pick-top{display:flex;align-items:center;gap:8px;flex:none;height:44px}
 .cb-view .cb-pick-tabs{padding:0;background:none;flex:0 1 auto;min-width:0;overflow-x:auto;scrollbar-width:none}
 .cb-view .cb-pick-tabs button{flex:none;padding:0 12px;color:var(--sub)}
 .cb-view .cb-pick-tabs button.cb-on{color:var(--blue)}
 .cb-pick-dot{width:8px;height:8px;border-radius:50%;background:var(--lamp)}
 .cb-pick-origin{flex:none;font-size:13px;color:var(--sub);white-space:nowrap}
 .cb-view .cb-pick-use{flex:none;white-space:nowrap}
 .cb-view .cb-pick-drop{flex:none;height:44px;padding:0 12px;border-radius:999px;font-size:14px;color:var(--sub);white-space:nowrap}
 .cb-view .cb-pick-none{flex:1;min-height:0;display:flex;flex-wrap:wrap;align-items:center;align-content:center;justify-content:center;gap:8px 16px}
 .cb-pick-ask{font-size:14px;line-height:20px;color:var(--ink);text-wrap:pretty}
 .cb-pick-wall{flex:1;min-height:0;container-type:size;display:flex;gap:8px;padding:2px;overflow:auto hidden}
 /* As big as fits, the film's shape: all of them side by side, or the full height of the panel; past that they scroll. */
 .cb-pick-tile{flex:none;display:flex;flex-direction:column;gap:4px;cursor:pointer;
  width:max(min(96px,(100cqh - 24px) * var(--ar)),min((100cqw - (var(--n) - 1) * 8px) / var(--n),(100cqh - 24px) * var(--ar)))}
 .cb-view .cb-pick-tile>.cb-choose{flex:none;width:100%;min-height:0;aspect-ratio:var(--ar,16/9)}
 .cb-view .cb-pick-tile.up>.cb-choose{box-shadow:0 0 0 2px var(--ink)}
 .cb-pick-name{display:block;height:20px;font-size:13px;line-height:20px;text-align:center;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .cb-pick-tile:is(.on,.up)>.cb-pick-name{color:var(--ink)}
 .cb-pick-wait-tile{border-radius:8px;background:var(--raise-2);height:calc(100% - 24px)}
 .cb-pick-sound{width:max(120px,min((100cqw - (var(--n) - 1) * 8px) / var(--n),240px));border-radius:8px;background:var(--well);cursor:default}
 .cb-pick-sound.up{box-shadow:0 0 0 2px var(--ink)}
 .cb-pick-sound.on{box-shadow:0 0 0 2px var(--accent)}
 .cb-view .cb-pick-sound .cb-pick-name{display:flex;align-items:center;justify-content:center;gap:4px;height:44px;width:100%;border-radius:0 0 8px 8px;font-size:14px;font-weight:500;color:var(--ink)}
 .cb-view .cb-pick-sound .cb-pick-name svg{width:16px;height:16px;color:var(--blue)}
 .cb-pick-hear{flex:1;min-height:0;display:flex;align-items:center;gap:8px;padding:0 8px}
 .cb-view .cb-pick-play{flex:none;width:44px;padding:0;border-radius:50%;background:var(--raise-2)}
 .cb-view .cb-pick-play svg{width:16px;height:16px}
 .cb-pick-wave{flex:1;min-width:0;height:min(48px,100%);display:flex;align-items:center;gap:2px;overflow:hidden}
 .cb-pick-wave i{flex:1;min-width:1px;border-radius:4px;background:currentColor;opacity:.72;transform-origin:center}
 .sounding .cb-pick-wave i{animation:cb-pick-wave .6s infinite alternate}
 .cb-pick-spin{width:16px;height:16px;border:2px solid var(--dim);border-top-color:var(--ink);border-radius:50%;animation:cb-pick-turn 1s linear infinite}
 .cb-pick-cover{position:absolute;inset:0;pointer-events:none}
 .cb-pick-cover>*{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;animation:cb-pick-show 200ms var(--curve)}
 .cb-pick-cover>.cb-pick-blend{opacity:.5;animation:none}
 .cb-pick-peek{position:absolute;z-index:2;left:12px;top:12px;max-width:calc(100% - 24px);padding:4px 12px;border-radius:8px;background:rgb(0 0 0/.72);color:#fff;
  font-size:13px;line-height:20px;font-weight:600;pointer-events:none}
 .cb-pick-peek .cb-told{min-height:20px;padding:0;color:inherit;font-size:13px}
 @keyframes cb-pick-show{from{opacity:0}}
 @keyframes cb-pick-wave{to{transform:scaleY(.45)}}
 @container (width < 600px){.cb-view .cb-pick-tabs button{padding:0 8px}.cb-view .cb-pick-tabs svg,.cb-pick-origin{display:none}}
`)
    // ------------------------------------------------------------------ 多来点 / 少来点 (task AD)
    // One press says it about the picked shot, the same press again takes it back. Nothing goes into the composer: the
    // director reads his reactions himself. The strip shows them at once; the shot list catches up on its next load.
    function useReact({id,label,shots,shot,fail,setOffer}){
      const [mine,setMine]=useState({})
      useEffect(()=>setMine({}),[id,label])
      const of=shotId=>shotId in mine?mine[shotId]:shots.find(x=>x.id===shotId)?.react??null
      async function send(shotId,value,was){
        setMine(m=>({...m,[shotId]:value}))
        try{await post('react',{film:id,version:label,shot:shotId,value});return true}
        catch(e){setMine(m=>({...m,[shotId]:was}));fail(e);return false}
      }
      async function set(value){
        if(!shot)return
        const shotId=shot.id,was=of(shotId),next=was===value?null:value
        if(await send(shotId,next,was))setOffer({id:'react'+performance.now(),kind:'react',act:()=>send(shotId,was,next)})
      }
      return {of,set,value:shot?of(shot.id):null}
    }
    // ------------------------------------------------------------------ a dot while watching (task AD)
    // Playing, a click on the picture does not stop the film: it leaves a red dot at that frame (a `mark` note with the frame
    // as he saw it), on the strip's top edge. 撤回 takes the dot back for 5 s. Pressing a dot, playing or not, stops there,
    // opening the pen without putting anything in the composer. Only a saved circle consumes the bookmark.
    function useMarks({id,v,label,frame,sid,video,data,refresh,fail,setOffer,revisit}){
      const [fresh,setFresh]=useState([]),[gone,setGone]=useState([])
      // 红点看输入口里的条还在不在（chipIn）：条被手动删掉/加上时立刻重读。订阅在 Viewer 那一处（useChipRev），
      // useMarks 是 Viewer 渲染的一部分，Viewer 重画就会重读这里。
      // A dot he went back to has moved into the composer with its frame; it leaves the strip while its chip is there.
      const stored=(data.notes||[]).filter(n=>n.kind==='mark'&&n.version===label&&n.state==='draft'&&Number.isFinite(n.frame)&&!gone.includes(n.id)&&
        !(sid&&chipIn(sid,'clapperboard-note:'+n.id))&&!chipSentOff('clapperboard-note:'+n.id))
      const list=[...stored.map(n=>({key:n.id,frame:n.frame,note:n})),...fresh.filter(m=>m.version===label&&!stored.some(n=>n.id===m.note?.id))]
      async function takeBack(note){
        setGone(g=>[...g,note.id])
        try{
          // The host failing puts its chip back (it has one once he went back to the dot).
          await withdraw(sid,'clapperboard-note:'+note.id,()=>post('note.update',{film:id,note:note.id,delete:true}))
          await refresh()
        }catch(e){setGone(g=>g.filter(x=>x!==note.id));if(e.code!=='already_sent')fail(e)}
      }
      function leave(){
        const el=video.current
        if(!el)return false
        const at=frame,key='mark'+performance.now()
        let image
        try{image=capture(el,v,at,[],'').image}catch{}
        setFresh(l=>[...l,{key,frame:at,version:label}])
        ;(async()=>{
          try{
            const {note}=await post('note',{film:id,kind:'mark',version:label,frame:at,...(image?{image}:{})})
            setFresh(l=>l.map(m=>m.key===key?{...m,note}:m))
            setOffer({id:'mark'+note.id,kind:'mark',source:'clapperboard-note:'+note.id,rev:note.rev||0,absent:true,act:()=>takeBack(note)})
            await refresh()
          }catch(e){fail(e)}
          finally{setFresh(l=>l.filter(m=>m.key!==key))}
        })()
        return true
      }
      const pins=place=>list.map(m=>h('button',{key:'pin'+m.key,type:'button',className:'cb-mark-pin'+(m.note?'':' new'),style:{left:place(m.frame)+'px'},
        'aria-label':t('回看'),title:t('回看'),disabled:!m.note,onPointerDown:e=>e.stopPropagation(),onClick:()=>revisit(m.note)},h('i')))
      return {leave,pins}
    }
    STYLES.push(`
 .cb-mark-pin{position:absolute;z-index:4;top:0;display:grid;place-items:center;width:44px;height:44px;margin:-22px 0 0 -22px;padding:0;
  border-radius:50%;corner-shape:round;background:none!important}
 .cb-mark-pin:disabled{opacity:1}
 .cb-mark-pin i{width:11px;height:11px;border-radius:50%;corner-shape:round;background:#FF4F3A;box-shadow:0 0 0 2px var(--stage);
  transition:transform 140ms var(--curve);animation:cb-pop 200ms var(--curve)}
 .cb-mark-pin:not(:disabled):is(:hover,:focus-visible) i{transform:scale(1.3)}
`)
    // ------------------------------------------------------------------ other takes of a shot (task AG)
    // A shot filmed more than one way across the cuts: its takes are the first tab of 换一种 (44-pick.js), beside the samples
    // the director makes, and are chosen the same way. A press on one plays it over the picture and changes nothing; 用这个
    // puts it in his cut and plays from there, one step he can take back. On the strip the stacked mark at a cell's bottom
    // right opens the same tab: it shows under the pointer and on the picked cell (blue, and always there, once he put in
    // another take). On a cell so narrow that a 44 button would lie over its middle there is no button: a press anywhere on
    // it picks the shot, and 换一种 on the row has its takes, as for every cell; the blue mark there only tells.
    const TAKES='拍法'
    function useTakes({id,v,label,shot,open,close,fail,data}){
      const [list,setList]=useState(null),[peek,setPeek]=useState(null),of=open&&shot?shot.id:null
      useEffect(()=>{
        setList(null);setPeek(null)
        if(!of)return
        let live=true
        request('takes',{film:id,shot:of}).then(x=>{if(live)setList(Array.isArray(x)?x:[])},e=>{if(live){close();fail(e)}})
        return ()=>{live=false}
      },[id,label,of])
      // The clip in front of him in the cut on the strip, or nothing where a take cannot go in (his cut sent, the
      // director's picture up over his own cut, a shelf clip).
      const front=()=>{
        const ct=cutNow.ct,i=ct?.editable?ct.here().index:-1,c=i<0?null:ct.from()[i]
        return c&&!c.shelf&&c.shot===shot?.id?{ct,c,i}:null
      }
      function put(k){
        const at=front()
        close()
        if(!at)return
        const {ct:cut,c,i}=at,next=cut.from().map((x,j)=>j===i?{...x,version:k.version,start:k.start,full:k.frames,in:0,out:k.frames}:x)
        // A take starts his cut (if none was up) on that take: it plays from the clip's start, as it always has.
        cut.edit(next,cutStart(next,i))
        cut.setPos(cutStart(next,i));cut.setSel(c.key);cut.setGlanced(null);cut.setPlaying(true)
      }
      const name=(k,n,using)=>k.version===using?t('现在用的'):list.length===2?t(n?'之前一版':'最新一版'):stamp(k.at)
      return {
        any:()=>(shot?.takes||1)>1&&!!front(),
        cover:peek&&group(h('div',{className:'cb-pick-cover','aria-hidden':true,key:'take'+peek.version},
          h(TakePeek,{film:id,shot:shot?.id,k:peek,fps:data.versions.find(x=>x.label===peek.version)?.fps||v.fps})),
          peek.version!==front()?.c.version&&pickNote(t('只是看看，还没算数'))),
        part(){
          const c=front()?.c,using=c?.version
          // The take in use, cut shorter by him: using it again gives it its whole length back.
          const fresh=peek&&c&&(peek.version!==using||c.in>0||c.out!==peek.frames)
          return {act:fresh&&btn(t('用这个拍法'),e=>{put(peek);if(!e.detail)focusSoon('.cb-view .cb-film')},'cb-primary cb-pick-use',{'data-act':'take-use'}),
            body:pickWall((list||[1,2]).map((k,n)=>typeof k!=='object'?h('i',{key:n,className:'cb-pick-tile cb-pick-wait-tile'}):
              h(PickTile,{key:k.version,on:k.version===using,up:peek===k,name:name(k,n,using),pick:()=>setPeek(peek===k?null:k)},
                h('img',{alt:'',draggable:false,src:thumb(id,k.version,shot.id)}))))}
        }
      }
    }
    // One take over the picture, round and round without sound. Its thumbnail stands there until its own first frame is up,
    // so nothing of the shots around it ever shows.
    function TakePeek({film,shot,k,fps}){
      const el=useRef(),[up,setUp]=useState(false)
      useEffect(()=>{
        const video=el.current,from=k.start/fps,to=(k.start+Math.max(1,k.frames-1))/fps
        let handle
        const again=()=>{video.currentTime=from+.001;video.play().catch(()=>{})}
        const step=(_,m)=>{
          if(m.mediaTime>=to-.001)again()
          else if(m.mediaTime>=from-.02)setUp(true)
          handle=video.requestVideoFrameCallback(step)
        }
        handle=video.requestVideoFrameCallback(step)
        video.addEventListener('loadedmetadata',again);video.addEventListener('ended',again)
        if(video.readyState)again()
        return ()=>{video.cancelVideoFrameCallback(handle);video.removeEventListener('loadedmetadata',again);video.removeEventListener('ended',again);video.pause()}
      },[])
      return group(h('img',{alt:'',src:thumb(film,k.version,shot)}),h('video',{ref:el,src:media(film,k.version),muted:true,playsInline:true,preload:'auto',style:{opacity:up?1:0}}))
    }
    // The mark on a cell. How many takes each shot has comes from one table, built again only when the director's list changes.
    function useTakeMark({cut,current,picked,seek,pick,disabled}){
      const takes=React.useMemo(()=>{
        const m=new Map()
        for(const s of cut?.shots||[])if(!m.has(s.id))m.set(s.id,s.takes||1)
        return m
      },[cut?.shots])
      return c=>{
        const clip=c.s.clip
        if(!cut||disabled||cut.locked||!cut.editable||!c.s.id||(takes.get(clip?clip.shot:c.s.id)||1)<2)return null
        const changed=!!clip&&!clip.shelf&&clip.version!==cut.label
        if(c.w<96)return changed&&c.w>=64?span('cb-cut-pile cb-on cb-cut-tell',icon('takes')):null
        return h('button',{type:'button',className:'cb-cut-ui cb-cut-pile'+(changed?' cb-on':''),tabIndex:c.s.id===picked?0:-1,
          'aria-label':t('这个镜头拍过几种，点开换一种'),title:t('这个镜头拍过几种，点开换一种'),
          onClick:e=>{if(c.s.id!==current?.id)seek(c.s.start);pick?.(TAKES,!e.detail,clip?clip.shot:c.s.id)}},icon('takes'))
      }
    }
    STYLES.push(`
 .cb-view .cb-cut-pile{position:absolute;z-index:3;right:0;bottom:0;display:grid;place-items:end;width:44px;height:44px;padding:0;background:none;opacity:0;pointer-events:none;
  transition:opacity 140ms var(--curve)}
 .cb-view :is(.cb-cell:is(:hover,.hov,.pick)>.cb-cut-pile,.cb-cut-pile.cb-on,.cb-cut-pile:focus-visible){opacity:1;background:none;pointer-events:auto}
 .cb-view .cb-cut-pile.cb-cut-tell{pointer-events:none}
 .cb-view .cb-cut-pile:not(:disabled):hover{background:none}
 .cb-cut-pile svg{width:24px;height:24px;margin:4px;padding:4px;border-radius:4px;background:#161618dd;color:var(--ink)}
 .cb-view .cb-cut-pile:hover svg{background:var(--raise-2)}
 .cb-view .cb-cut-pile.cb-on svg{background:var(--accent);color:var(--white)}
`)
    function capture(video,v,frame,lines,comment) {
      // A playing mark can be left just as playback starts. Its picture is optional, never attach the old one.
      if(video.seeking||video.readyState<2)return {}
      const [w,height]=v.size||[1920,1080],canvas=document.createElement('canvas')
      canvas.width=w;canvas.height=height
      const ctx=canvas.getContext('2d')
      // As he saw it: a film of another shape than its version says stands between black bars, and he circled over that.
      const k=Math.min(w/video.videoWidth,height/video.videoHeight),fit=(n,full)=>Math.abs(n*k-full)<2?full:n*k
      const vw=fit(video.videoWidth,w),vh=fit(video.videoHeight,height)
      ctx.drawImage(video,(w-vw)/2,(height-vh)/2,vw,vh)
      ctx.lineWidth=INK_W;ctx.lineJoin=ctx.lineCap='round';ctx.strokeStyle=INK
      const strokes=lines.map(line=>line.map(pt=>pt.map(Math.round)))
      strokes.forEach(line=>ctx.stroke(new Path2D(pathOf(line))))
      return {version:v.label,frame,strokes,comment,image:canvas.toDataURL('image/jpeg',.86)}
    }
    // Centre and vertical extent of some strokes, as percentages of the frame.
    function spotOf(strokes,[w,height]){
      let l=w,top=height,r=0,b=0,any=false
      for(const line of strokes)for(const [x,y] of line){any=true;l=Math.min(l,x);r=Math.max(r,x);top=Math.min(top,y);b=Math.max(b,y)}
      return any?{x:(l+r)/2/w*100,y:(top+b)/2/height*100,top:top/height*100,bottom:b/height*100}:null
    }
    function near(strokes,size){
      const s=spotOf(strokes,size)
      if(!s)return ''
      const row=s.y<100/3?'上方':s.y>200/3?'下方':'中间',side=s.x<100/3?'偏左':s.x>200/3?'偏右':''
      return row==='中间'&&!side?'画面正中':'画面'+row+side
    }
    const across=(x,half)=>'clamp(min(50%,'+half+'px),'+x+'%,max(50%,100% - '+half+'px))'
    const inked=(lines,key,className)=>lines.map((l,i)=>h('path',{key:key+i,className,d:pathOf(l),fill:'none',stroke:INK,strokeWidth:INK_W,strokeLinecap:'round',strokeLinejoin:'round'}))
    // A circle let go of lands: it settles from a touch bigger, and three short red lines spring off its top right.
    function Sparks({line,w}){
      const xs=line.map(p=>p[0]),ys=line.map(p=>p[1]),x1=Math.min(...xs),x2=Math.max(...xs),y1=Math.min(...ys),y2=Math.max(...ys)
      const x=(x1+x2)/2+(x2-x1)/2*.72,y=(y1+y2)/2-(y2-y1)/2*.72,gap=w*.012,long=w*.016
      return h('g',{className:'cb-sparks'},[-80,-42,-4].map(a=>{
        const c=Math.cos(a*Math.PI/180),s=Math.sin(a*Math.PI/180)
        return h('line',{key:a,x1:x+c*gap,y1:y+s*gap,x2:x+c*(gap+long),y2:y+s*(gap+long),stroke:INK,strokeWidth:INK_W*.8,strokeLinecap:'round',
          style:{'--dx':c*long*.7+'px','--dy':s*long*.7+'px'}})
      }))
    }
    // The circle tool is on: a drag draws, a tap without a drag counts as clicking somewhere else.
    function Ink({size,lines,stroke}){
      const [w,height]=size,[live,setLive]=useState(null),held=useRef()
      function point(e){
        const r=e.currentTarget.getBoundingClientRect()
        return [limit((e.clientX-r.left)/r.width,0,1)*w,limit((e.clientY-r.top)/r.height,0,1)*height]
      }
      function down(e){
        if(e.button)return
        e.currentTarget.setPointerCapture(e.pointerId)
        held.current={x:e.clientX,y:e.clientY,points:[point(e)],moved:false}
      }
      function move(e){
        const g=held.current
        if(!g||!g.moved&&Math.hypot(e.clientX-g.x,e.clientY-g.y)<4)return
        g.moved=true;g.points.push(point(e));setLive(g.points.slice())
      }
      function up(){
        const g=held.current
        held.current=null;setLive(null)
        if(g)stroke(g.moved?g.points:null)
      }
      return h('svg',{className:'cb-ink',viewBox:'0 0 '+w+' '+height,onPointerDown:down,onPointerMove:move,onPointerUp:up,onPointerCancel:up},
        inked(lines,'i','cb-stroke'),live&&inked([live],'live'),
        lines.length>0&&!live&&h(Sparks,{key:'spark'+lines.length,line:lines[lines.length-1],w}))
    }
    // Writing on the picture: right under the circle (over it near the bottom edge), quick words beside the box.
    function Write({strokes,size,area,phrases,text,edit,leave,undo}){
      const box=useRef(),[place,setPlace]=useState(0),spot=spotOf(strokes,size)||{x:50,top:50,bottom:50}
      useLayoutEffect(()=>{area.current?.focus({preventScroll:true})},[])
      // 先把字框按文字调高（最多 120），再量它会不会顶出画面——顺序反过来时，粘贴多行那一帧量到的是旧高度，只能等
      // 下一次重画（以前是 10s 轮询）才补量，快捷词和撤销钮会被画框裁掉。字框自己变大变小（换行、宽度变）也再量。
      useLayoutEffect(()=>{
        const el=area.current
        if(el){el.style.height='auto';el.style.height=Math.min(el.scrollHeight,120)+'px'}
      },[text])
      useLayoutEffect(()=>{
        const el=box.current,frame=el?.parentElement
        if(!el||!frame)return
        const fit=()=>{
          if(place>1)return
          const b=el.getBoundingClientRect(),f=frame.getBoundingClientRect()
          if(b.bottom>f.bottom-4||b.top<f.top+4)setPlace(place+1)
        }
        fit()
        const watch=new ResizeObserver(fit)
        watch.observe(el)
        return ()=>watch.disconnect()
      })
      function key(e){
        e.stopPropagation()
        if(e.nativeEvent.isComposing||e.keyCode===229)return
        if(e.key==='Escape'){e.preventDefault();undo()}
        else if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();if(text.trim())leave(text.trim())}
      }
      const left=across(spot.x,230)
      const style=place===0?{left,top:'calc('+spot.bottom+'% + 12px)'}:place===1?{left,bottom:'calc('+(100-spot.top)+'% + 12px)'}:{left,bottom:'8px'}
      // The check at the end of the field keeps the line exactly as Enter does; grey and off while the field is empty.
      return h('div',{ref:box,className:'cb-write','data-place':place,style,onPointerDown:e=>e.stopPropagation()},
        div('cb-field',h('textarea',{ref:area,rows:1,value:text,'aria-label':t('意见'),enterKeyHint:'done',onChange:e=>edit(e.target.value),onKeyDown:key}),
          btn(icon('check'),()=>{if(text.trim())leave(text.trim())},'cb-keep'+(text.trim()?' on':''),{'aria-label':t('加入要发的话'),title:t('加入要发的话'),disabled:!text.trim()})),
        div('cb-phrases',phrases.map(p=>btn(t(p),()=>leave((text.trim()?text.trim()+'，':'')+t(p)),'cb-phrase',{key:p})),
          span('cb-grow'),tool('undo','撤销',undo)))
    }
    // Notes already left on this frame: the circle and his words stay on the picture. While playing they come and go as the
    // film passes them (`pass` = seconds on screen; `held` = it was already up when the film started, so it does not fade in).
    // His words never sit on the director's line in the corner: under the ring, else over it, else just above the director.
    // A note brought over from the old version whose film was rendered again since (`stale`): the picture under it is no
    // longer the one he circled, so the ring is not drawn on it. The picture he circled then is shown with his words instead.
    const markSpot=(m,size)=>m.stale?null:spotOf(m.strokes,size)
    // Where his words go by their ring. The film's own caption sits along the foot of the picture (SAID_BAND of its height):
    // his words do not lie on it. Under the ring when that stays clear of the caption band, else over the ring; a ring that
    // is itself at the foot has them over it. Never on the director's line (`say`, a box, or null). Still by the ring when
    // nothing is clear of the band (a ring as tall as the picture); a number = px from the foot, above the director's line.
    // <pure:said-place>
    const SAID_BAND=.24
    // o: H (layer height) · high (the label's height) · left/right (its sides) · top/bottom (the ring, % of H) · say (box|null)
    function saidPlace(o){
      const gap=8,a=o.say,band=o.H*(1-SAID_BAND)
      const top={b:o.H*o.bottom/100+10,a:o.H*o.top/100-10-o.high}
      const fits=k=>top[k]>=4&&top[k]+o.high<=o.H-4
      const offSay=k=>!a||o.right<a.left-gap||o.left>a.right+gap||top[k]+o.high<a.top-gap||top[k]>a.bottom+gap
      const offBand=k=>top[k]+o.high<=band
      const order=o.bottom>82?['a','b']:['b','a']
      return order.find(k=>fits(k)&&offSay(k)&&offBand(k))||order.find(k=>fits(k)&&offSay(k))||(a?Math.round(o.H-a.top+gap):order[0])
    }
    // </pure:said-place>
    function Said({marks,size}){
      const [w,height]=size
      const layer=useRef(),[place,setPlace]=useState({}),[,redo]=useState(0)
      const fade=m=>m.pass?{animation:'cb-pass '+m.pass+'s var(--curve) '+(m.held?-.15*m.pass:0)+'s both'}:null
      useLayoutEffect(()=>{
        const seen=new ResizeObserver(()=>redo(n=>n+1))
        seen.observe(layer.current)
        return ()=>seen.disconnect()
      },[])
      useLayoutEffect(()=>{
        // Layout boxes, not screen boxes: both lines may still be sliding in.
        const next={},el0=layer.current,say=el0.parentNode.querySelector(':scope>.cb-say'),H=el0.offsetHeight
        const a=say?{left:say.offsetLeft,top:say.offsetTop,right:say.offsetLeft+say.offsetWidth,bottom:say.offsetTop+say.offsetHeight}:null
        for(const el of el0.children){
          const m=marks.find(m=>m.key===el.dataset.key),s=m&&markSpot(m,size)
          if(!s)continue
          const left=el.offsetLeft-el.offsetWidth/2,p=saidPlace({H,high:el.offsetHeight,left,right:left+el.offsetWidth,top:s.top,bottom:s.bottom,say:a})
          if(p!==(s.bottom>82?'a':'b'))next[m.key]=p
        }
        if(JSON.stringify(next)!==JSON.stringify(place))setPlace(next)
      })
      return group(h('svg',{className:'cb-left',viewBox:'0 0 '+w+' '+height,'aria-hidden':true},
        marks.map(m=>!m.stale&&h('g',{key:m.key,style:fade(m)},inked(m.strokes,m.key)))),
        h('div',{ref:layer,className:'cb-saids'},marks.map((m,i)=>{
          const s=markSpot(m,size),p=place[m.key]??(s&&s.bottom>82?'a':'b'),then=m.stale&&m.img
          return (!!m.text||!!then)&&h('div',{key:m.key,'data-key':m.key,className:'cb-said'+(then?' then':''),style:{...(!s?{left:'50%',top:12+i*44+'px'}:
            typeof p==='number'?{left:across(s.x,180),bottom:p+'px'}:
            p==='a'?{left:across(s.x,180),bottom:'calc('+(100-s.top)+'% + 10px)'}:{left:across(s.x,180),top:'calc('+s.bottom+'% + 10px)'}),...fade(m)}},
            then&&h('img',{src:m.img,alt:''}),m.text)
        })))
    }
    // His notes on the progress bar. Hover or focus shows the circled frame and his words; a click goes to that frame. A drag
    // that starts on a ring scrubs, as it would on the bar under it.
    function Ticks({marks,frames,size,seek,disabled,place,frameAt}){
      const [peek,setPeek]=useState(null),held=useRef(null)
      // Positions and drags go through the filmstrip's own scale (cells are as wide as their shots, not even).
      const at=f=>place(f)+'px',open=marks.find(m=>m.key===peek)
      const off=key=>setPeek(p=>p===key?null:p)
      function down(e){
        if(e.button)return
        e.currentTarget.setPointerCapture(e.pointerId)
        held.current={x:e.clientX,moved:false}
      }
      function move(e){
        const g=held.current
        if(!g||!g.moved&&Math.abs(e.clientX-g.x)<4)return
        g.moved=true;setPeek(null)
        seek(frameAt(e.clientX))
      }
      function go(m){
        const g=held.current
        held.current=null;setPeek(null)
        if(!g?.moved)seek(m.frame)
      }
      return group(marks.map(m=>h('button',{key:m.key,type:'button',className:'cb-tick',style:{'--at':at(m.frame)},disabled,
          'aria-label':m.text||t('意见'),onPointerDown:down,onPointerMove:move,onPointerCancel:()=>{held.current=null},onClick:()=>go(m),
          onPointerEnter:()=>held.current||setPeek(m.key),onPointerLeave:()=>off(m.key),onFocus:()=>setPeek(m.key),onBlur:()=>off(m.key)},h('i'))),
        open&&h('div',{className:'cb-peek',style:{'--at':at(open.frame)},'aria-hidden':true},
          // The circle is in the picture already; drawn again on top it stays readable this small.
          open.img&&div('cb-pic',h('img',{src:open.img,alt:''}),h('svg',{viewBox:'0 0 '+size[0]+' '+size[1]},open.strokes.map((l,i)=>
            h('path',{key:i,d:pathOf(l),fill:'none',stroke:INK,strokeWidth:2,vectorEffect:'non-scaling-stroke',strokeLinecap:'round',strokeLinejoin:'round'})))),
          !!open.text&&span('',open.text)))
    }
    // The last change can be taken back for a few seconds, always from the same place: the right end of the row under the
    // picture. It never takes the focus; hovering or focusing it holds it there.
    function Undo({act,gone}){
      const [held,hold]=useState(false)
      useEffect(()=>{
        if(held||!matchMedia('(prefers-reduced-motion: reduce)').matches)return
        const timer=setTimeout(gone,5000)
        return ()=>clearTimeout(timer)
      },[held])
      return btn(group(icon('undo'),t('撤销')),act,'cb-undo'+(held?' held':''),{onAnimationEnd:e=>{if(e.animationName==='cb-life')gone()},
        onPointerEnter:()=>hold(true),onPointerLeave:()=>hold(false),onFocus:()=>hold(true),onBlur:()=>hold(false)})
    }
    // ------------------------------------------------------------------ 换个角度 (task AH)
    // 44-pick's row calls cbRecam(shot). The picture keeps the frame under the playhead and stands it up as clay (53-relief):
    // he drags it round the middle of the picture, wheels or pinches it nearer. Only when he presses 用这个角度 does
    // Host render the same turn and keep it as a draft note; it goes to the composer as a chip, the
    // picture shows the frame and the new angle side by side, the cell on the strip carries a cube, 撤回 stays five seconds.
    // The row's arrow, Esc, another shot, playing, 换个角度 again, taking hold of the strip (a cell lifted to move, a trim
    // handle, the + on its seam), a pick on an open sample wall, or a line of words under the picture leave and keep nothing.
    Object.assign(paths,{minus:'M5 12h14'})
    // failed: frames whose depth failed; the next try asks Host once with retry=1 to start it again.
    // seq: every opening gets its own number, never reused, so an answer for an earlier opening is never taken for this one.
    const recamBus={open:null,marks:new Set(),seen:new Set(),failed:new Set(),seq:0}
    // Asking Host about one shot's angle (its key, recam:<film>:<cut>:<shot>) goes one request after another: Host keeps one
    // draft a shot and puts every new turn in its place, so each answer is dealt with before the next question goes.
    recamBus.queue=new Map()
    function recamQueue(key,fn){
      const run=(recamBus.queue.get(key)||Promise.resolve()).then(fn),tail=run.catch(()=>{})
      recamBus.queue.set(key,tail)
      tail.then(()=>{if(recamBus.queue.get(key)===tail)recamBus.queue.delete(key)})
      return run
    }
    function cbRecam(shot){if(shot)recamBus.open?.(shot)}
    // Leaving from elsewhere on the board (43-drag.js: a cell lifted to move, a trim handle, the + on its seam): recamBus.leave
    // is the one leave() below, so the white model closes the same way as Esc and a turn not kept leaves nothing.
    function cbRecamLeave(){recamBus.leave?.()}
    // A cell whose shot has a new angle asked for in this cut.
    function RecamMark({film,version,shot}){
      const [,tick]=useState(0)
      useEffect(()=>{const f=()=>tick(n=>n+1);recamBus.seen.add(f);return ()=>{recamBus.seen.delete(f)}},[])
      return recamBus.marks.has(film+'|'+version+'|'+shot)?h('span',{className:'cb-recam-mark',role:'img',title:t('你给这个镜头换过角度'),'aria-label':t('你给这个镜头换过角度')},icon('cube')):null
    }
    // Near an end of the range a drag moves less and stops at the end (the mock's 2° of give, 0.03 for distance).
    const recamDamp=(x,{min,max},s)=>x>max-s?max-s+Math.min(s,(x-max+s)*.42):x<min+s?min+s-Math.min(s,(min+s-x)*.42):x
    const RECAM_HOME={right:0,up:0,back:1}
    const recamMoved=c=>Math.abs(c.right)>=.05||Math.abs(c.up)>=.05||Math.abs(c.back-1)>=.005
    // A camera note as its chip: his words from Host, and under them what the director needs (as clapperboard_notes lists a
    // camera note). The one builder: a turn just kept and a note added back from the list read the same.
    function recamRef(film,label,n,{shot=n.shot?.id,caption,frame=n.frame,fps,recam=n.recam}){
      const p=n.cameraPaths||{}
      const img=[n.imagePath||'','机位：'+JSON.stringify(n.camera),'产物目录：'+(p.dir||''),'补全提示词：'+(p.prompt||''),'原画面：'+(p.frame||'')].join('\n')
      return {kind:'note',film,id:n.id,version:label,shot,caption:caption||'',at:Number.isFinite(frame)?time(frame/fps):'',words:n.comment,img,
        see:[rel('thumb',{film,version:label,shot}),rel('recam.media',{film,id:recam,name:'reproj'})]}
    }
    function Recam({film,v,shot,frame,pk,playing,video,sid,notes,setOffer,refresh,fail}){
      const label=v.label
      // The cube on the strip: every camera note of this film not yet passed.
      const marks=new Set((notes||[]).filter(n=>n.kind==='camera'&&n.state!=='passed'&&n.shot?.id).map(n=>film+'|'+n.version+'|'+n.shot.id))
      useEffect(()=>{
        if(marks.size===recamBus.marks.size&&[...marks].every(k=>recamBus.marks.has(k)))return
        recamBus.marks=marks;recamBus.seen.forEach(f=>f())
      })
      const [on,setOn]=useState(null),[cam,setCam]=useState(RECAM_HOME)
      const live=useRef({}),canvas=useRef(),layer=useRef(),still=useRef(),now=useRef(on)
      now.current=on
      // The one way out: on goes empty and the effects below drop the timers and the GL; a turn never kept leaves nothing.
      const leave=()=>setOn(null)
      recamBus.leave=leave
      recamBus.open=s=>{const n=++recamBus.seq;setOn(o=>o&&o.shot===s.id?null:{shot:s.id,frame,phase:'wait',since:performance.now(),n})}
      useEffect(()=>()=>{recamBus.open=null;recamBus.leave=null},[])
      // Gone from the page (another film, the board folded): the timers and the GL go with it, so nothing is kept for the
      // film he left, and an answer still on its way finds no opening to land in (keep deletes it).
      useEffect(()=>()=>{
        const L=live.current
        clearTimeout(L.reveal);cancelAnimationFrame(L.raf);L.gl?.drop()
        live.current={};now.current=null
      },[])
      useEffect(()=>{if(on&&(playing||pk.id!==on.shot||frame!==on.frame))leave()},[on,playing,pk.id,frame])
      // A hand on something that would change the board under the white model — a pick on a sample wall already open, a line
      // of words (its hit sits under the relief for the mouse; Tab still reaches it) — is leaving too: the picture closes
      // and keeps nothing, as Esc does. 43-drag.js calls recamBus.leave for a lifted cell, a trim handle and the + on a seam.
      useEffect(()=>{
        if(!on)return
        const away=e=>{if(e.target?.closest?.('.cb-pick-wall,.cb-retext-hit,.cb-retext-field'))leave()}
        document.addEventListener('pointerdown',away,true)
        document.addEventListener('focusin',away,true)
        return ()=>{document.removeEventListener('pointerdown',away,true);document.removeEventListener('focusin',away,true)}
      },[!!on])
      // Leaving drops the timers and the GL context; a turn that was never kept leaves nothing behind.
      useEffect(()=>{
        if(on)return
        const L=live.current
        clearTimeout(L.reveal);cancelAnimationFrame(L.raf);L.gl?.drop()
        live.current={};setCam(RECAM_HOME)
      },[on])
      // The frame as it stands, once: the waiting picture greys from it and the pair shows it on the left.
      useLayoutEffect(()=>{
        const el=video.current,c=still.current
        if(!on||!el||!c||c.dataset.n===String(on.n))return
        c.dataset.n=on.n;c.width=el.videoWidth||1280;c.height=el.videoHeight||720
        try{c.getContext('2d').drawImage(el,0,0,c.width,c.height)}catch{}
      })
      // The depth of this frame: Host answers 202 while it prepares (first: the model is still coming), polled; failed
      // puts the button back as it was.
      const key=on&&on.n
      useEffect(()=>{
        if(!on)return
        let alive=true,timer
        const params={film,version:label,frame:on.frame},fk=film+'|'+label+'|'+on.frame
        let retry=recamBus.failed.has(fk)
        ;(async()=>{
          try{
            const meta=await request('depth.meta',params)
            for(;;){
              const r=await fetch(url('depth',retry?{...params,retry:1}:params),{cache:'no-store'})
              retry=false
              if(!alive)return
              if(r.ok&&/image\/png/.test(r.headers.get('content-type')||'')){
                recamBus.failed.delete(fk)
                const png=await reliefPng(await r.arrayBuffer())
                if(!alive)return
                const model=reliefModel(png,meta),wide=png.w>=png.h
                const cols=wide?240:Math.round(240*png.w/png.h),rows=wide?Math.round(240*png.h/png.w):240
                Object.assign(live.current,{meta,model,mesh:reliefMesh(model,cols,rows),P:model.pivot(meta.defaults?.pivot||[.5,.5]),
                  range:meta.range||meta.dragRange,cam:{...RECAM_HOME},raw:1})
                setOn(o=>o&&o.n===on.n?{...o,phase:'turn',ready:performance.now()}:o)
                return
              }
              const s=await r.json().catch(()=>({}))
              if(!alive)return
              if(s.state!=='preparing'){if(s.state==='failed')recamBus.failed.add(fk);setOn(null);return}
              // The first time, Host is fetching the model (20–35 s): it says so in one sentence (say), shown on the picture.
              if(s.first)setOn(o=>o&&o.n===on.n&&(!o.first||o.say!==(s.say||''))?{...o,first:true,say:s.say||''}:o)
              await new Promise(go=>{timer=setTimeout(go,1500)})
              if(!alive)return
            }
          }catch{if(alive)setOn(null)}
        })()
        return ()=>{alive=false;clearTimeout(timer)}
      },[key])
      // One draw per animation frame while something moves: the camera, clay ⇄ picture, the shrink on the way in.
      function draw(){
        const L=live.current
        L.raf=0
        if(!L.gl)return
        const t=performance.now(),k=1-Math.exp(-(t-(L.last||t))/60)
        L.last=t
        let busy=L.dirty
        for(const [a,b] of [['mix','mixTo'],['scale','scaleTo'],['out','outTo']]){L[a]+=(L[b]-L[a])*k;if(Math.abs(L[b]-L[a])>.002)busy=true;else L[a]=L[b]}
        if(L.camTo){
          for(const a of ['right','up','back'])L.cam[a]+=(L.camTo[a]-L.cam[a])*k
          if(['right','up','back'].every(a=>Math.abs(L.camTo[a]-L.cam[a])<.01)){L.cam={...L.camTo};L.camTo=null}
          busy=true;setCam({...L.cam})
        }
        L.dirty=false
        L.gl.draw(reliefPose(L.P,L.cam),L.model,{mix:L.mix,out:L.out,scale:L.scale})
        L.count=(L.count||0)+1
        if(busy)L.raf=requestAnimationFrame(draw)
      }
      const kick=()=>{const L=live.current;if(!L.raf)L.raf=requestAnimationFrame(draw)}
      // The GL relief, once the depth is in; it starts as the picture at full size and settles into clay at 0.74.
      // No WebGL: the frame itself turns in CSS 3D (on.flat), as the mock did.
      useLayoutEffect(()=>{
        const L=live.current,c=canvas.current
        if(!on||on.phase==='wait'||!c||!L.mesh)return
        const fit=()=>{const d=Math.min(2,devicePixelRatio||1);c.width=Math.round(c.clientWidth*d);c.height=Math.round(c.clientHeight*d);L.dirty=true;kick()}
        fit()
        L.gl=reliefGL(c,still.current,L.mesh)
        if(!L.gl){setOn(o=>o&&{...o,flat:true});return}
        Object.assign(L,{mix:on.ready-on.since>400?.25:1,mixTo:0,scale:1,scaleTo:.74,out:0,outTo:0})
        kick()
        // For measuring: n frames turning, back comes the frame rate.
        // For measuring, not for him: cbBench gives frames a second turning on animation frames and the cost of one draw;
        // cbShot draws one camera at the picture's own size and returns it, to lay beside Host's reproj.png.
        c.cbBench=async(n=120)=>{
          const was=L.cam,turn=i=>reliefPose(L.P,{...was,right:Math.sin(i/9)*12}),o={mix:L.mix,out:L.out,scale:L.scale}
          let t=performance.now()
          for(let i=0;i<20;i++){L.gl.draw(turn(i),L.model,o);L.gl.wait()}
          const drawMs=+((performance.now()-t)/20).toFixed(2)
          const fps=await new Promise(done=>{let i=0;t=performance.now();const step=()=>{L.gl.draw(turn(i),L.model,o);if(++i<n)requestAnimationFrame(step);else done(Math.round(n*1000/(performance.now()-t)))};step()})
          L.dirty=true;kick()
          return {fps,drawMs,cells:L.mesh.idx.length/3}
        }
        c.cbCount=()=>L.count||0
        c.cbShot=cam=>{L.gl.draw(reliefPose(L.P,{...RECAM_HOME,...cam}),L.model,{mix:1,out:0,scale:1});const u=c.toDataURL('image/png');L.dirty=true;kick();return u}
        const seen=new ResizeObserver(fit)
        seen.observe(c)
        return ()=>seen.disconnect()
      },[on?.n,on&&on.phase!=='wait'])
      const range=()=>live.current.range||{right:{min:-15,max:15},up:{min:-5,max:15},back:{min:.8,max:1.1}}
      // Turning: clay with a little of the picture. Still for 300ms: preview only.
      function touch(){
        const L=live.current
        clearTimeout(L.reveal)
        L.mixTo=.15;L.outTo=0;L.dirty=true;kick()
        if(now.current?.phase==='pair')setOn(o=>o&&{...o,phase:'turn'})
      }
      function rest(){
        const L=live.current
        L.reveal=setTimeout(()=>{L.mixTo=1;L.outTo=.65;kick()},300)
      }
      function down(e){
        const L=live.current
        if(e.button||!L.mesh||L.posting||e.target.closest('.cb-recam-keys,.cb-recam-x'))return
        e.currentTarget.setPointerCapture(e.pointerId)
        L.drag={x:e.clientX,y:e.clientY,from:{...L.cam},w:e.currentTarget.clientWidth||800};L.camTo=null
        touch()
      }
      // Across the picture the mock's 0.084° a pixel at its 776: the frame follows the hand (the camera goes the other way).
      function move(e){
        const L=live.current,g=L.drag
        if(!g)return
        const k=65/g.w,r=range()
        L.cam={...L.cam,right:recamDamp(g.from.right-(e.clientX-g.x)*k,r.right,2),up:recamDamp(g.from.up-(e.clientY-g.y)*k,r.up,2)}
        L.dirty=true;kick();setCam({...L.cam})
      }
      function lift(){const L=live.current;if(!L.drag)return;L.drag=null;setCam({...L.cam});rest()}
      useEffect(()=>{
        const el=layer.current
        if(!el)return
        const wheel=e=>{
          const L=live.current
          if(!L.mesh||L.posting)return
          e.preventDefault()
          const r=range().back
          L.raw=limit((L.raw??L.cam.back)+e.deltaY*(e.ctrlKey?.006:.0006),r.min-.1,r.max+.1)
          L.camTo=null;L.cam={...L.cam,back:recamDamp(L.raw,r,.03)};setCam({...L.cam})
          touch();rest()
        }
        el.addEventListener('wheel',wheel,{passive:false})
        return ()=>el.removeEventListener('wheel',wheel)
      },[!!on])
      function nudge(to){
        const L=live.current
        if(!L.mesh||L.posting)return
        const r=range().back
        L.camTo={...L.cam,...to,back:limit(to.back??L.cam.back,r.min,r.max)};L.raw=L.camTo.back
        touch();rest()
      }
      const chipRef=(n,recam,o)=>recamRef(film,label,n,{shot:o.shot,caption:shot?.caption,frame:o.frame,fps:v.fps,recam})
      const notesNow=useRef(notes)
      notesNow.current=notes
      async function keep(){
        const L=live.current,o=now.current
        if(!o||!L.mesh||L.drag||L.posting)return
        const c={...(L.camTo||L.cam)}
        if(!recamMoved(c))return
        // One chip per shot on this cut (recam:<film>:<cut>:<shot>): a new turn replaces it, also after leaving and coming
        // back. One that cannot be replaced now (a quote in the draft) keeps nothing and says so.
        const key='recam:'+film+':'+label+':'+o.shot
        if(sid&&!chipFree(sid,key))return fail(chipStuck())
        L.posting=true
        setOn(x=>x&&x.n===o.n?{...x,phase:'keep'}:x)
        try{
          await recamQueue(key,async()=>{
            // A draft of this shot's angle there before this turn (its chip, or the note itself): Host puts this one in its
            // place, whether he is still here or not.
            const had=!!(sid&&chipAt(sid,key))||(notesNow.current||[]).some(x=>x.kind==='camera'&&x.state==='draft'&&x.version===label&&x.shot?.id===o.shot)
            const r=await post('recam',{film,version:label,shot:o.shot,frame:o.frame,
              camera:{right:+c.right.toFixed(2),up:+c.up.toFixed(2),back:+c.back.toFixed(3),pivot:[.5,.5]}})
            const n=r.note,here=now.current?.n===o.n
            // He left while Host rendered it, with nothing kept for this shot before: nothing stays.
            if(!here&&!had){await post('note.update',{film,note:n.id,delete:true}).then(refresh,()=>{});return}
            // Still here, or the turn took the place of an earlier one: the chip under the shot's key becomes this one, so the
            // composer never carries a turn Host no longer has.
            if(sid)putChip(sid,key,chipRef(n,r.recam.id,o),t('换个角度'))
            if(!here)return refresh()
            setOffer({id:'recam'+n.id,source:'clapperboard-note:'+n.id,act:()=>takeBack(n.id,key)})
            setOn(x=>x&&x.n===o.n?{...x,phase:'pair',pair:{note:n.id,recam:r.recam.id}}:x)
            refresh()
          })
        }catch(e){
          if(e.code!=='camera_unchanged')fail(e)
          setOn(x=>x&&x.n===o.n&&x.phase==='keep'?{...x,phase:'turn'}:x)
        }finally{L.posting=false}
      }
      // 条被手删（30-chat.js forgetThings）：和撤回一样，画面回到他转到的那一下（前后对照收起）；点了恢复，对照回来。
      const gonePair=useRef(null)
      useThings(e=>{
        if(e.film!==film)return
        const ids=(e.items||[]).filter(i=>i.type==='note').map(i=>i.id),cur=now.current
        if(e.type==='gone'&&cur?.pair&&ids.includes(cur.pair.note)){
          gonePair.current={n:cur.n,pair:cur.pair}
          setOn(x=>x&&x.pair?.note===cur.pair.note?{...x,phase:'turn',pair:null}:x)
        }
        const g=gonePair.current
        if(g&&ids.includes(g.pair.note)&&(e.type==='back'||e.type==='purged')){
          gonePair.current=null
          if(e.type==='back')setOn(x=>x&&x.n===g.n&&!x.pair&&x.phase==='turn'?{...x,phase:'pair',pair:g.pair}:x)
        }
      })
      // 撤回: the chip and the draft go, the picture goes back to the turn he had. The host failing puts the chip back.
      async function takeBack(id,key){
        try{
          await recamQueue(key,()=>withdraw(sid,'clapperboard-note:'+id,()=>post('note.update',{film,note:id,delete:true})))
          setOn(x=>x&&x.pair?.note===id?{...x,phase:'turn',pair:null}:x)
          await refresh()
        }catch(e){fail(e)}
      }
      if(!on)return null
      const r=range(),x=-cam.right,y=cam.up,z=1.9-cam.back,end=(a,{min,max})=>Math.abs(a-min)<.01||Math.abs(a-max)<.01
      const phase=on.phase,turning=phase==='turn'||phase==='keep'
      const flat=on.flat&&phase!=='wait'?{transform:'perspective(850px) rotateY('+x+'deg) rotateX('+y+'deg) scale('+(.74*z)+')'}:undefined
      return h('div',{ref:layer,className:'cb-recam '+phase+(on.first?' first':'')+(on.flat?' flat':''),
          onPointerDown:down,onPointerMove:move,onPointerUp:lift,onPointerCancel:lift},
        h('canvas',{ref:still,className:'cb-recam-still','aria-hidden':true,style:flat}),
        phase!=='wait'&&!on.flat&&h('canvas',{ref:canvas,className:'cb-recam-relief','aria-hidden':true}),
        phase==='wait'&&on.first&&!!on.say&&h('p',{className:'cb-recam-say',role:'status'},t(on.say)),
        phase==='pair'&&h('img',{className:'cb-recam-new',key:on.pair.recam,src:url('recam.media',{film,id:on.pair.recam,name:'reproj'}),alt:'',draggable:false}),
        turning&&h('svg',{className:'cb-recam-orbit',viewBox:'0 0 800 450','aria-hidden':true},
          h('path',{d:'M120 406Q400 460 680 406'}),h('path',{d:'M60 86Q24 225 60 364'}),
          h('path',{className:end(cam.right,r.right)?'limit':'',d:'M120 398l-3 16 M680 398l3 16'}),
          h('path',{className:end(cam.up,r.up)?'limit':'',d:'M52 84l16 4 M52 366l16 -4'}),
          h('circle',{r:7,cx:400+x*18.66,cy:433-27*(x/15)**2}),h('circle',{r:7,cy:364-(y+5)*13.9,cx:42+18*((y-5)/10)**2}),
          h('path',{className:end(cam.back,r.back)?'limit':'',d:'M740 160v130'}),h('circle',{r:6,cx:740,cy:290-(z-.8)*433})),
        btn(icon('close'),leave,'cb-tool cb-recam-x',{title:t('关闭'),'aria-label':t('关闭')}),
        phase!=='wait'&&div('cb-recam-keys',
          div('cb-group',btn(icon('minus'),()=>nudge({back:cam.back+.1}),'',{'aria-label':t('远一点')}),
            btn(t('回正'),()=>nudge(RECAM_HOME),'',{disabled:!recamMoved(cam)}),
            btn(icon('add'),()=>nudge({back:cam.back-.1}),'',{'aria-label':t('近一点')})),
          phase==='turn'&&!live.current.drag&&recamMoved(cam)&&btn(group(icon('check'),t('用这个角度')),keep,'cb-primary cb-recam-keep'),
          phase==='pair'&&sid&&chipIn(sid,'clapperboard-note:'+on.pair.note)&&h(SaidQueued,{stay:true})))
    }
    STYLES.push(`
 .cb-view .cb-recam{position:absolute;inset:0;z-index:4;cursor:grab;touch-action:none;overflow:hidden}
 .cb-view .cb-recam:active{cursor:grabbing}
 .cb-view .cb-recam::before{content:'';position:absolute;inset:0;background:radial-gradient(ellipse,var(--raise-2),transparent 72%),var(--stage);
  opacity:1;transition:opacity 240ms var(--curve)}
 .cb-view .cb-recam.wait{cursor:default}
 .cb-view .cb-recam.wait::before{opacity:0}
 .cb-view .cb-recam canvas{position:absolute;inset:0;width:100%;height:100%}
 .cb-view .cb-recam-still{opacity:0;transition:opacity 200ms var(--curve)}
 .cb-view .cb-recam.wait .cb-recam-still{filter:grayscale(1) contrast(.62) brightness(1.18);animation:cb-recam-grey 6s cubic-bezier(.3,.7,.4,1) forwards,
  cb-recam-breathe 2.4s 6s ease-in-out infinite alternate}
 .cb-view .cb-recam.wait.first .cb-recam-still{animation:cb-recam-grey 40s cubic-bezier(.3,.7,.4,1) forwards,cb-recam-breathe 2.4s 40s ease-in-out infinite alternate}
 @keyframes cb-recam-grey{from{opacity:0}to{opacity:.9}}
 .cb-view .cb-recam-say{position:absolute;left:16px;right:16px;bottom:16px;width:fit-content;margin:0 auto;padding:8px 16px;border-radius:16px;background:var(--raise);color:var(--ink);
  font-size:13px;line-height:18px;text-align:center;text-wrap:pretty;pointer-events:none;animation:cb-arrive 240ms var(--curve)}
 @keyframes cb-recam-breathe{from{opacity:.9}to{opacity:.7}}
 .cb-view .cb-recam.flat .cb-recam-still{opacity:1;filter:grayscale(1) contrast(.7) brightness(1.15);transition:transform 140ms var(--curve)}
 .cb-view .cb-recam.keep .cb-recam-relief{animation:cb-recam-breathe 1.2s ease-in-out infinite alternate}
 .cb-view .cb-recam.pair .cb-recam-relief{opacity:0}
 .cb-view .cb-recam.pair .cb-recam-still,.cb-view .cb-recam-new{position:absolute;inset:auto;top:50%;width:calc(50% - 4px);height:auto;aspect-ratio:var(--ar);
  opacity:1;transform:translateY(-50%);animation:cb-recam-in 240ms var(--curve)}
 .cb-view .cb-recam.pair .cb-recam-still{left:0}
 .cb-view .cb-recam-new{right:0;outline:2px solid var(--accent);outline-offset:-2px}
 @keyframes cb-recam-in{from{opacity:0}}
 .cb-view .cb-recam-orbit{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
 .cb-view .cb-recam-orbit path,.cb-view .cb-recam-orbit circle{stroke:var(--sub);stroke-width:1.5;fill:none;vector-effect:non-scaling-stroke}
 .cb-view .cb-recam-orbit circle{fill:var(--accent);stroke:var(--white)}
 .cb-view .cb-recam-orbit .limit{stroke:var(--accent);stroke-width:4}
 .cb-view .cb-recam-x{position:absolute;z-index:1;right:8px;top:8px;border-radius:50%;background:var(--raise);color:var(--ink);cursor:pointer}
 .cb-view .cb-recam-x:hover{background:var(--raise-2)}
 .cb-view .cb-recam-keys{position:absolute;left:8px;top:8px;max-width:calc(100% - 68px);display:flex;align-items:center;flex-wrap:wrap;gap:8px;cursor:default;animation:cb-recam-in 240ms var(--curve)}
 .cb-view .cb-recam-keys .cb-told{background:var(--stage);border-radius:16px;padding:4px 12px}
 .cb-view .cb-recam-keys button{min-width:44px;height:44px;padding:0 12px;justify-content:center;font-size:14px}
 .cb-view .cb-recam-keys .cb-group button{padding:0 12px}
 .cb-view .cb-recam-keys .cb-recam-keep{padding:0 20px}
 .cb-view:has(.cb-recam) .cb-saids{opacity:0;transition:opacity 200ms var(--curve)}
 .cb-recam-mark{position:absolute;z-index:3;left:6px;bottom:6px;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;
  background:var(--accent);color:var(--white);pointer-events:none;animation:cb-pop 200ms var(--curve)}
 .cb-recam-mark svg{width:14px;height:14px}
 .cb-cell:has(.cb-recam-mark) .cb-pick-stamps{left:31px}
 .cb-cell:has(>.cb-retext-mark) .cb-recam-mark{left:31px}
 .cb-cell:has(>.cb-retext-mark):has(.cb-recam-mark) .cb-pick-stamps{left:56px}
`)
    // ------------------------------------------------------------------ the relief (task AH)
    // One paused frame stood up by its depth map: a grid moved by depth, drawn with WebGL and seen through the same pinhole
    // camera recam.py uses (depth.meta: hfov_deg, z0, eps_d, depth_k; an orbit round the pivot point that keeps looking at
    // it), so the turn he sees here is the turn Host renders. Clay while he turns, the picture once he stops.

    // The depth map is a 16-bit PNG and the browser's own decoder stops at 8 bits, so it is read here.
    async function reliefPng(buf){
      const b=new Uint8Array(buf),dv=new DataView(buf),parts=[]
      let p=8,w=0,h=0,bits=8,type=0
      while(p+8<=b.length){
        const n=dv.getUint32(p),kind=String.fromCharCode(b[p+4],b[p+5],b[p+6],b[p+7])
        if(kind==='IHDR'){w=dv.getUint32(p+8);h=dv.getUint32(p+12);bits=b[p+16];type=b[p+17];if(b[p+20])throw Error('interlaced')}
        else if(kind==='IDAT')parts.push(b.subarray(p+8,p+8+n))
        else if(kind==='IEND')break
        p+=12+n
      }
      const raw=new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
      const bpp=({0:1,2:3,4:2,6:4}[type]||1)*bits/8,row=w*bpp,q=new Uint16Array(w*h)
      let prev=new Uint8Array(row),cur=new Uint8Array(row)
      for(let y=0;y<h;y++){
        const f=raw[y*(row+1)],o=y*(row+1)+1
        for(let i=0;i<row;i++){
          const a=i>=bpp?cur[i-bpp]:0,up=prev[i],c=i>=bpp?prev[i-bpp]:0
          let v=raw[o+i]
          if(f===1)v+=a;else if(f===2)v+=up;else if(f===3)v+=(a+up)>>1
          else if(f===4){const pa=Math.abs(up-c),pb=Math.abs(a-c),pc=Math.abs(a+up-2*c);v+=pa<=pb&&pa<=pc?a:pb<=pc?up:c}
          cur[i]=v
        }
        for(let x=0;x<w;x++){const i=x*bpp;q[y*w+x]=bits===16?cur[i]<<8|cur[i+1]:cur[i]*257}
        const swap=prev;prev=cur;cur=swap
      }
      return {w,h,q}
    }
    // Depth → points, as recam.py: d = k·v/(1−v); Z = z0·(median d + eps)/(d + eps); X = (x+½−cx)/f·Z; f = W/2 / tan(hfov/2).
    function reliefModel({w,h,q},meta){
      const k=meta.depth_k??1,z0=meta.z0??10,eps=meta.eps_d??.05,hfov=meta.hfov_deg??55
      const dOf=n=>{const v=Math.min(n/65535,65534/65535);return k*v/(1-v)}
      // The median of d through a histogram of the 16-bit values (d grows with them); numpy averages the middle two.
      const hist=new Uint32Array(65536)
      for(let i=0;i<q.length;i++)hist[q[i]]++
      const nth=m=>{let s=0;for(let i=0;i<65536;i++){s+=hist[i];if(s>m)return i}return 65535}
      const N=q.length,dMed=N%2?dOf(nth(N>>1)):(dOf(nth(N/2-1))+dOf(nth(N/2)))/2
      const f=w/2/Math.tan(hfov*Math.PI/360),cx=w/2,cy=h/2,zOf=d=>z0*(dMed+eps)/(d+eps)
      // The point it turns round: the median d of the 9×9 pixels at pivot [u, v].
      function pivot([pu,pv]){
        const px=limit(Math.round(pu*w-.5),0,w-1),py=limit(Math.round(pv*h-.5),0,h-1),win=[]
        for(let y=Math.max(0,py-4);y<Math.min(h,py+5);y++)for(let x=Math.max(0,px-4);x<Math.min(w,px+5);x++)win.push(dOf(q[y*w+x]))
        win.sort((a,b)=>a-b)
        const n=win.length,z=zOf(n%2?win[n>>1]:(win[n/2-1]+win[n/2])/2)
        return [(px+.5-cx)/f*z,(py+.5-cy)/f*z,z]
      }
      return {w,h,f,cx,cy,q,dOf,zOf,pivot}
    }
    // The new camera, as recam.py camera_pose: back scales the distance to P, right turns round the world's up (0,−1,0),
    // up raises the elevation; it looks at P. World = the original camera: x right, y down, z ahead. R is row-major.
    function reliefPose(P,{right=0,up=0,back=1}){
      if(!right&&!up&&back===1)return {C:[0,0,0],R:[1,0,0,0,1,0,0,0,1]}
      const rad=Math.PI/180,r=Math.hypot(P[0],P[1],P[2])*back
      let hx=-P[0],hz=-P[2],rh=Math.hypot(hx,hz)
      if(rh<1e-9){hx=0;hz=1;rh=1}
      hx/=rh;hz/=rh
      const elev=limit(Math.atan2(P[1],rh)+up*rad,-89*rad,89*rad),c=Math.cos(right*rad),s=Math.sin(right*rad)
      const nx=c*hx-s*hz,nz=s*hx+c*hz
      const C=[P[0]+r*Math.cos(elev)*nx,P[1]-r*Math.sin(elev),P[2]+r*Math.cos(elev)*nz]
      const F=[P[0]-C[0],P[1]-C[1],P[2]-C[2]],fl=Math.hypot(...F)
      for(let i=0;i<3;i++)F[i]/=fl
      // x = forward × (0,−1,0), y = forward × x
      const xl=Math.hypot(F[2],F[0]),X=[F[2]/xl,0,-F[0]/xl]
      const Y=[F[1]*X[2]-F[2]*X[1],F[2]*X[0]-F[0]*X[2],F[0]*X[1]-F[1]*X[0]]
      return {C,R:[...X,...Y,...F]}
    }
    // The grid: (cols+1)×(rows+1) points at image positions, each moved to its depth. Normals face the original camera, lit
    // as recam.py's white model; along a depth edge each side keeps its own normal (white.png turns those to face the camera).
    function reliefMesh(m,cols,rows){
      const {w,h,f,cx,cy,q,dOf,zOf}=m,W=cols+1,nv=W*(rows+1)
      const pos=new Float32Array(nv*3),uv=new Float32Array(nv*2),nor=new Float32Array(nv*3),d=(x,y)=>dOf(q[y*w+x])
      let far=0
      for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
        const n=j*W+i,X=i/cols*w,Y=j/rows*h
        const x=limit(X-.5,0,w-1),y=limit(Y-.5,0,h-1),x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(w-1,x0+1),y1=Math.min(h-1,y0+1),a=x-x0,b=y-y0
        const Z=zOf((d(x0,y0)*(1-a)+d(x1,y0)*a)*(1-b)+(d(x0,y1)*(1-a)+d(x1,y1)*a)*b)
        pos[n*3]=(X-cx)/f*Z;pos[n*3+1]=(Y-cy)/f*Z;pos[n*3+2]=Z;far=Math.max(far,Z)
        uv[n*2]=i/cols;uv[n*2+1]=j/rows
      }
      const at=(i,j,k)=>pos[(limit(j,0,rows)*W+limit(i,0,cols))*3+k]
      for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
        const n=j*W+i,z=pos[n*3+2],P=[pos[n*3],pos[n*3+1],z]
        // Each way, the neighbour on the same side of a depth edge (the smaller change): no bright seams along edges.
        const step=(di,dj)=>{
          const df=i+di<=cols&&j+dj<=rows?Math.abs(at(i+di,j+dj,2)-z):Infinity,db=i-di>=0&&j-dj>=0?Math.abs(at(i-di,j-dj,2)-z):Infinity
          return df<=db?[0,1,2].map(k=>at(i+di,j+dj,k)-P[k]):[0,1,2].map(k=>P[k]-at(i-di,j-dj,k))
        }
        const u=step(1,0),v=step(0,1)
        let N=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]
        if(N[0]*P[0]+N[1]*P[1]+N[2]*P[2]>0)N=N.map(c=>-c)
        const l=Math.hypot(...N)
        if(!l)N=P.map(c=>-c)
        const L=Math.hypot(...N)||1
        nor[n*3]=N[0]/L;nor[n*3+1]=N[1]/L;nor[n*3+2]=N[2]/L
      }
      // A triangle across a depth edge (its depths more than 8% apart: about 3% of the cells, past the knee where smooth
      // surfaces end) is left out, so what the turn uncovers shows the stage, as Host's reprojection leaves it black.
      const idx=new Uint16Array(cols*rows*6),zz=n=>pos[n*3+2]
      let p=0
      const tri=(a,b,c)=>{const lo=Math.min(zz(a),zz(b),zz(c)),hi=Math.max(zz(a),zz(b),zz(c));if(hi<=lo*1.08){idx[p++]=a;idx[p++]=b;idx[p++]=c}}
      for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){const a=j*W+i,c=a+W;tri(a,c,a+1);tri(a+1,c,c+1)}
      return {pos,uv,nor,idx:idx.subarray(0,p),far}
    }
    // Drawn as recam.py projects: p = R·(X − C); u = f·p.x/p.z + cx. The picture's own frame (a box scale× the canvas,
    // centred) stays full; what the turn brings in from outside it fades by `out`. `mix` 0 is clay, 1 the picture.
    const RELIEF_VS='attribute vec3 aPos;attribute vec2 aUv;attribute vec3 aNor;uniform mat3 uR;uniform vec3 uC;uniform vec4 uK;'+
      'varying vec2 vUv;varying vec3 vNor;varying vec3 vPos;void main(){vec3 p=(aPos-uC)*uR;vUv=aUv;vNor=aNor;vPos=aPos;'+
      'gl_Position=vec4(uK.x*p.x,-uK.y*p.y,uK.z*p.z+uK.w,p.z);}'
    const RELIEF_FS='precision highp float;uniform sampler2D uTex;uniform vec3 uC;uniform float uMix;uniform float uOut;uniform vec4 uBox;'+
      'varying vec2 vUv;varying vec3 vNor;varying vec3 vPos;void main(){vec3 n=normalize(vNor);vec3 e=normalize(uC-vPos);'+
      'if(dot(n,e)<0.0)n=-n;float head=max(dot(n,e),0.0);float lam=max(dot(n,normalize(vec3(-0.35,-0.60,-0.72))),0.0);'+
      'float clay=0.80*(0.30+0.70*(0.55*head+0.45*lam));vec3 c=mix(vec3(clay),texture2D(uTex,vUv).rgb,uMix);'+
      'vec2 d=abs(gl_FragCoord.xy-uBox.xy)-uBox.zw;float a=max(d.x,d.y)>0.0?1.0-uOut:1.0;gl_FragColor=vec4(c*a,a);}'
    function reliefGL(canvas,source,mesh){
      const gl=canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:true})
      if(!gl)return null
      const shader=(type,src)=>{const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);return s}
      const prog=gl.createProgram()
      gl.attachShader(prog,shader(gl.VERTEX_SHADER,RELIEF_VS));gl.attachShader(prog,shader(gl.FRAGMENT_SHADER,RELIEF_FS))
      gl.linkProgram(prog)
      if(!gl.getProgramParameter(prog,gl.LINK_STATUS))return null
      gl.useProgram(prog)
      const attr=(name,data,size)=>{
        const b=gl.createBuffer(),at=gl.getAttribLocation(prog,name)
        gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW)
        gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,size,gl.FLOAT,false,0,0)
      }
      attr('aPos',mesh.pos,3);attr('aUv',mesh.uv,2);attr('aNor',mesh.nor,3)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.idx,gl.STATIC_DRAW)
      gl.bindTexture(gl.TEXTURE_2D,gl.createTexture())
      for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])
        gl.texParameteri(gl.TEXTURE_2D,k,v)
      try{gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source)}catch{return null}
      const u=name=>gl.getUniformLocation(prog,name),near=.05,far=mesh.far*4+10
      gl.enable(gl.DEPTH_TEST)
      return {
        draw({C,R},m,{mix,out,scale}){
          const W=canvas.width,H=canvas.height
          gl.viewport(0,0,W,H);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
          gl.uniformMatrix3fv(u('uR'),false,R);gl.uniform3fv(u('uC'),C)
          gl.uniform4f(u('uK'),2*m.f/m.w*scale,2*m.f/m.h*scale,(far+near)/(far-near),-2*far*near/(far-near))
          gl.uniform1f(u('uMix'),mix);gl.uniform1f(u('uOut'),out);gl.uniform4f(u('uBox'),W/2,H/2,W/2*scale,H/2*scale)
          gl.drawElements(gl.TRIANGLES,mesh.idx.length,gl.UNSIGNED_SHORT,0)
        },
        wait(){gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4))},
        drop(){gl.getExtension('WEBGL_lose_context')?.loseContext()}
      }
    }
    // ------------------------------------------------------------------ 直接改字 (task AJ)
    // The lines of words the director drew into the picture come with the cut (`texts` on a shot: the words, a box as parts
    // of the frame, the frames of the shot they show on). Stopped, every such line on this frame answers the pointer: a faint
    // frame on hover (Tab reaches it too), and a press turns it into the words themselves, in place, over a patch of the
    // colour round it. Enter keeps it (not the Enter that picks a character in an input method), Esc or nothing changed
    // lets it go, pressing elsewhere keeps a change. A kept line shows its new words whenever the film stands on those
    // frames, with the red edge of his own; it goes into the composer as 改字 with the frame as it would look, and its cell
    // on the strip carries a red T. Playing, the picture is the film as it is. Words grown into the picture are not
    // registered, so nothing answers there.
    Object.assign(paths,{retext:'M5 7V4h14v3M12 4v16M8.5 20h7'})
    // What the strip reads for its cells (the view writes it while it renders, just before the strip).
    const retextSeen={film:null,label:null,shots:new Set()}
    const retextKey=(shot,line)=>shot+'/'+line
    // Words whose saving failed, by film and cut, then by line: {to, frame, at}. They wait there (70-viewer.js inkOwed).
    const retextOwed=keptBy('cb-retext-owed:',x=>!!x&&Object.values(x).length>0&&Object.values(x).every(w=>typeof w?.to==='string'&&Number.isInteger(w.frame)))
    function retextOwe(cut,line,x){
      const {[line]:was,...all}=retextOwed.get(cut)||{}
      if(x)retextOwed.set(cut,{...all,[line]:x})
      else if(was)Object.keys(all).length?retextOwed.set(cut,all):retextOwed.delete(cut)
    }
    // Which way a line grows: a centred one stays centred, one at the right edge grows left, any other grows right.
    function retextAlign([x,,w]){return Math.abs(x+w/2-.5)<.04?'center':x+w>.97?'right':'left'}
    const retextStyle=box=>({'--x':box[0],'--y':box[1],'--w':box[2],'--h':box[3]})
    // The colour round a line: just outside the four corners of its box and the middle of its sides, from the frame on
    // screen, the left side's and the right side's apart (the patch runs from one to the other). A picture that cannot be
    // read gives null, and the patch is a dark veil instead; a frame not painted yet (clear pixels) gives undefined: ask again.
    function retextCover(video,box){
      try{
        const W=video.videoWidth,H=video.videoHeight
        if(!W||!H||video.readyState<2)return undefined
        const s=Math.min(1,320/W),cw=Math.round(W*s),ch=Math.round(H*s)
        const c=retextCover.canvas||(retextCover.canvas=document.createElement('canvas'))
        if(c.width!==cw||c.height!==ch){c.width=cw;c.height=ch}
        const ctx=c.getContext('2d',{willReadFrequently:true})
        ctx.drawImage(video,0,0,cw,ch)
        const [x,y,w,hh]=box,d=3
        let blank=false
        const side=sx=>{
          let r=0,g=0,b=0,n=0
          for(const [py,dy] of [[y,-d],[y+hh/2,0],[y+hh,d]]){
            const X=Math.round(sx[0]*cw+sx[1]),Y=Math.round(py*ch+dy)
            if(X<1||Y<1||X>cw-2||Y>ch-2)continue
            const p=ctx.getImageData(X-1,Y-1,3,3).data
            for(let i=0;i<p.length;i+=4){r+=p[i];g+=p[i+1];b+=p[i+2];n++;if(p[i+3]<250)blank=true}
          }
          return n?'rgb('+[r,g,b].map(q=>Math.round(q/n)).join(' ')+')':null
        }
        const l=side([x,-d]),r=side([x+w,d])
        if(blank)return undefined
        return l||r?[l||r,r||l]:null
      }catch{return null}
    }
    // The cut supplies a rectangle and the original words, not a font or a writing mode. Test the fit in film pixels,
    // not percentages: a tall box may be one column, never treat the whole column height as the size of a character.
    // Both the stopped picture and the JPEG use this geometry. Uncertain layouts leave the photographed words intact.
    function retextLayout([W,H],{box,text,to},ctx){
      const [x,y,w,h]=box,bw=w*W,bh=h*H,short=Math.min(W,H)
      const vertical=bh>bw*1.6,across=vertical?bw:bh,along=vertical?bh:bw
      const family=vertical?'"Songti SC",serif':'system-ui,"PingFang SC",sans-serif'
      ctx.font='100px '+family
      const units=s=>vertical?[...s].length:ctx.measureText(s).width/100
      const pitch=along/units(text),px=.88*Math.min(across,pitch)
      if(!/[\r\n]/.test(text+to)&&(!vertical||/^[\p{Script=Han}]+$/u.test(text+to))&&
          across<=short*.2&&pitch>=across*.64&&pitch<=across*1.6&&px>0&&units(to)*px<=along){
        return {box,vertical,family,px,words:to,align:vertical?'center':retextAlign(box),step:Math.min(pitch,along/units(to))}
      }
      // A short, single-line note beside the box, bounded even when the submitted text is 200 characters long.
      const fs=short*.043,lh=fs*1.85,limit=W*.76
      ctx.font=fs+'px system-ui,sans-serif'
      const full=t('改成：')+to.replace(/\s+/g,' ')
      let words=full
      if(ctx.measureText(full).width>limit){
        const chars=[...full],prefix=n=>chars.slice(0,n).join('')+'…'
        let lo=0,hi=chars.length
        while(hi-lo>1){const n=(lo+hi)>>1;if(ctx.measureText(prefix(n)).width<=limit)lo=n;else hi=n}
        words=prefix(lo)
      }
      const width=(ctx.measureText(words).width+fs*1.5)/W,height=lh/H,gap=fs*.28/H
      const left=Math.max(.02,Math.min(.98-width,x+w/2-width/2))
      const top=y+h+height+gap<.99?y+h+gap:y-height-gap>.01?y-height-gap:(y>.5 ? .02 : .98-height)
      return {box:[left,top,width,height],tag:true,words,px:fs,align:'center',family:'system-ui,sans-serif'}
    }
    function retextPreviewStyle(p,H){
      return {...retextStyle(p.box),fontSize:p.px/H*100+'cqh',fontFamily:p.family,textAlign:p.align,
        ...(p.vertical?{writingMode:'vertical-rl',textOrientation:'upright',lineHeight:'calc(var(--w)*100cqw)',
          letterSpacing:(p.step-p.px)/p.px+'em'}:{})}
    }
    function retextFrame(video,v,lines){
      const [W,H]=v.size||[video.videoWidth,video.videoHeight],c=document.createElement('canvas')
      c.width=W;c.height=H
      const ctx=c.getContext('2d')
      ctx.drawImage(video,0,0,W,H)
      for(const l of lines){
        const {box,px:fs,align,family,words,vertical,step,tag}=retextLayout([W,H],l,ctx)
        const [x,y,w,hh]=box
        let fill='rgba(11,11,13,.6)'
        if(tag)fill='rgba(11,11,13,.85)'
        else if(l.cover){fill=ctx.createLinearGradient(x*W,0,(x+w)*W,0);fill.addColorStop(0,l.cover[0]);fill.addColorStop(1,l.cover[1])}
        ctx.fillStyle=fill
        ctx.beginPath();ctx.roundRect(x*W,y*H,w*W,hh*H,Math.min(8,hh*H/3));ctx.fill()
        ctx.font=fs+'px '+family
        ctx.textBaseline='middle';ctx.textAlign=align
        const ax=align==='center'?(x+w/2)*W:align==='right'?(x+w)*W:x*W
        ctx.fillStyle='#fff';ctx.shadowColor='rgba(0,0,0,.8)';ctx.shadowBlur=fs*.08
        const cy=(y+hh/2)*H
        if(vertical){
          const column=[...words]
          column.forEach((ch,i)=>ctx.fillText(ch,ax,cy+(i-(column.length-1)/2)*step))
        }else ctx.fillText(words,ax,cy,w*W)
        ctx.shadowBlur=0
      }
      return c.toDataURL('image/jpeg',.86)
    }
    // His change as a chip: where it is, which line, from what to what, and the frame as it would look. The line is found by
    // its id in the shot's lines now (Host keeps ids across a redelivery, so an id is not a place); its place there is the
    // row the director reads.
    function retextRef(film,note,shot,v){
      const r=noteRef(film,note,{caption:shot?.caption,fps:v.fps,size:v.size||[1920,1080]})
      const at=(shot?.texts||[]).findIndex(x=>String(x.id)===String(note.text.id))
      if(at<0)throw Object.assign(Error('stale'),{code:'stale'})
      return {...r,words:'『'+note.text.from+'』→『'+note.text.to+'』',retext:{line:at+1},
        see:note.image?[rel('image',{film,note:note.id,at:Date.now()})]:r.see}
    }
    // The line being written: the words themselves, on top of the patch, sized and aligned like the line.
    // Display only: leave shot metadata and the director's version untouched. In another cut,
    // require the new wording in the delivered lines, not just an old pending suggestion.
    function textCaption(shot,label,notes){
      let caption=shot.caption
      if(!caption||!shot.texts?.length)return caption
      const changes=new Map()
      for(const n of notes){
        const x=n.text
        if(n.kind!=='text'||n.shot?.id!==shot.id||!x?.from||!x.to||!caption.includes(x.from))continue
        if(n.version===label&&shot.texts.some(l=>l.id===x.id&&l.text===x.from))changes.set(x.from,x.to)
        else if(n.version!==label&&n.state!=='draft'&&!changes.has(x.from)&&shot.texts.some(l=>l.text===x.to))changes.set(x.from,x.to)
      }
      for(const [from,to] of changes)caption=caption.replace(from,()=>to)
      return caption
    }
    // `was`: the words the picture shows without this change; `start` may be words of his that failed to be saved.
    function RetextField({style,start,was,focus,keep,cancel}){
      const el=useRef(),done=useRef(false)
      useLayoutEffect(()=>{
        const f=el.current
        f.textContent=start.replace(/\s*\n\s*/g,' ')
        if(!focus||document.activeElement?.matches?.('input,textarea,[contenteditable]'))return
        f.focus({preventScroll:true})
        const r=document.createRange(),s=getSelection()
        r.selectNodeContents(f);s.removeAllRanges();s.addRange(r)
      },[])
      function finish(kept,back){
        if(done.current)return
        done.current=true
        const text=el.current.innerText.replace(/\s*\n\s*/g,' ').trim().slice(0,200)
        if(kept&&text&&text!==was.replace(/\s*\n\s*/g,' '))keep(text,back)
        else cancel(back)
      }
      return h('div',{ref:el,className:'cb-retext-field',contentEditable:'plaintext-only',role:'textbox','aria-label':t('改字'),
        spellCheck:false,style,
        onPointerDown:e=>e.stopPropagation(),
        onKeyDown:e=>{
          e.stopPropagation()
          if(e.nativeEvent.isComposing||e.keyCode===229)return
          if(e.key==='Escape'){e.preventDefault();finish(false,true)}
          else if(e.key==='Enter'){e.preventDefault();finish(true,true)}
        },
        onBlur:()=>finish(true,false)})
    }
    function Retext({id,v,label,shot,frame,playing,sid,video,notes,refresh,reload,fail,setOffer,tellAdded,off}){
      const [editing,setEditing]=useState(null),[fresh,setFresh]=useState({}),[covers,setCovers]=useState({})
      const hits=useRef({}),refocus=useRef(null),mineNow=useRef(),hot=useRef(null)
      const cutKey=id+'|'+label,owed=useKept(retextOwed,cutKey)
      const texts=shot?.texts||[]
      // His changes on this cut, one per line (the newest wins), and what a line shows now: a change on its way first, then
      // the stored one; null is the line as the film has it.
      const mine=new Map()
      for(const n of notes||[])if(n.kind==='text'&&n.version===label&&n.text&&n.shot)mine.set(retextKey(n.shot.id,n.text.id),n)
      mineNow.current=mine
      const nowOf=(s,l)=>{const f=fresh[label+'/'+retextKey(s,l)];return f?f.to:mine.get(retextKey(s,l))?.text?.to??null}
      const keys=[...mine.keys(),...Object.keys(fresh).filter(k=>k.startsWith(label+'/')).map(k=>k.slice(label.length+1))]
      Object.assign(retextSeen,{film:id,label,shots:new Set(keys.filter(k=>nowOf(...k.split('/'))!=null).map(k=>k.split('/')[0]))})
      const seen=!playing&&shot?texts.filter(x=>frame>=shot.start+x.in&&frame<shot.start+x.out):[]
      const open=x=>({shot:shot.id,line:x.id,frame,box:x.box,from:x.text,now:nowOf(shot.id,x.id),expected:expectedDraft(mine.get(retextKey(shot.id,x.id)))})
      const typing=editing&&shot&&editing.shot===shot.id&&seen.some(x=>x.id===editing.line)?editing:null
      // Nothing being written: a line whose words failed stands open with them. It takes the keys only right where it failed.
      const left=!typing&&!off&&owed&&seen.find(x=>owed[retextKey(shot.id,x.id)]),wait=left&&owed[retextKey(shot.id,left.id)]
      const edit=typing||(left?{...open(left),typed:wait.to,at:wait.at}:null)
      useEffect(()=>{hot.current=null})
      const need=seen.filter(x=>nowOf(shot.id,x.id)!=null||edit?.line===x.id).map(x=>x.id).join(' ')
      const ck=(shot?shot.id+'@'+frame:'')+'|'+need
      useEffect(()=>{if(playing)setEditing(null)},[playing])
      // The patch colour is read off the frame on screen once it has landed there.
      useEffect(()=>{
        const el=video.current
        if(!el||playing||!need||covers[ck])return
        let tries=0,timer
        const read=()=>{
          if(el.seeking)return
          clearTimeout(timer)
          const out={}
          let later=false
          for(const lid of need.split(' ')){
            const x=texts.find(item=>item.id===lid),c=x&&retextCover(el,x.box)
            if(c===undefined&&x)later=true
            else if(x)out[lid]=c
          }
          if(later&&tries++<30){timer=setTimeout(read,100);return}
          setCovers(c=>({...c,[ck]:out}))
        }
        read()
        el.addEventListener('seeked',read);el.addEventListener('loadeddata',read)
        return ()=>{clearTimeout(timer);el.removeEventListener('seeked',read);el.removeEventListener('loadeddata',read)}
      },[ck,playing])
      const coverOf=lid=>covers[ck]?.[lid]||null
      useLayoutEffect(()=>{const k=refocus.current;if(k&&!editing){refocus.current=null;hits.current[k]?.focus({preventScroll:true})}})
      if(!shot||playing||!seen.length)return null
      const show=(k,to)=>setFresh(f=>({...f,[k]:{to}})),forget=k=>setFresh(f=>{const {[k]:gone,...rest}=f;return rest})
      // The picture for the chip: this frame with every line he changed on it, this one as it is about to be.
      function picture(e,to){
        const rest=seen.filter(x=>x.id!==e.line&&nowOf(e.shot,x.id)!=null).map(x=>({box:x.box,text:x.text,to:nowOf(e.shot,x.id),cover:coverOf(x.id)}))
        try{return retextFrame(video.current,v,[...rest,{box:e.box,text:e.from,to,cover:coverOf(e.line)}])}catch{return null}
      }
      async function send(e,to,chip=true){
        // One chip per line (retext:<film>:<cut>:<shot>:<line>). One that cannot be replaced now (a quote in the draft):
        // nothing is sent, so the picture never shows words the message would not carry.
        // `was`: the line's words as this page has them (C1). Host refuses (409 text_changed) when its record of the line
        // says otherwise by now, and keeps nothing.
        const key='retext:'+id+':'+label+':'+e.shot+':'+e.line,was=mineNow.current.get(retextKey(e.shot,e.line))
        if(sid&&chip&&(!chipFree(sid,key)||was&&!chipFree(sid,'clapperboard-note:'+was.id)))throw chipStuck()
        const image=picture(e,to)
        const {note}=await post('note',{film:id,version:label,shot:e.shot,frame:e.frame,kind:'text',expected:e.expected,text:{id:e.line,to,was:e.from},...(image?{image}:{})})
        if(sid&&chip)try{putChip(sid,key,retextRef(id,note,shot,v),noteName(note,[shot],v.fps,t));tellAdded(note)}catch(err){fail(err)}
        return note
      }
      // The line changed under him (text_changed): the shot's lines are read again and the box shows them as they are now;
      // no chip, no 没成功, he presses the line again.
      const moved=err=>{if(err?.code!=='text_changed')return false;reload?.();return true}
      // 撤回: a new change goes; a change written over his earlier one (not sent yet) puts that one back. The host failing
      // puts the chip back as it was.
      async function takeBack({e,note,made,k}){
        show(k,e.now)
        try{
          await withdraw(sid,'clapperboard-note:'+note.id,had=>made?post('note.update',{film:id,note:note.id,rev:note.rev,delete:true}):send({...e,expected:{id:note.id,rev:note.rev}},e.now,!!had))
          await refresh()
        }catch(err){if(err.code!=='already_sent'&&!moved(err))fail(err);await refresh().catch(()=>{})}
        finally{forget(k)}
      }
      async function keep(e,to,back){
        const line=retextKey(e.shot,e.line)
        let saved=false
        setEditing(null);retextOwe(cutKey,line)
        if(back)refocus.current=e.line
        const k=label+'/'+retextKey(e.shot,e.line),old=mineNow.current.get(retextKey(e.shot,e.line)),draft=old?.state==='draft'?old:null
        // Written back to the film's own words: his change not sent yet goes (and can come back); a sent one stays.
        if(to===e.from){
          if(!draft||draft.thread?.at(-1)?.by==='owner')return
          show(k,null)
          try{
            await withdraw(sid,'clapperboard-note:'+draft.id,()=>post('note.update',{film:id,note:draft.id,rev:e.expected?.rev,delete:true}))
            setOffer({id:'retext'+draft.id+performance.now(),kind:'retext',act:()=>keep({...e,now:null,expected:null},e.now,false)})
            await refresh()
          }catch(err){if(err.code!=='already_sent')fail(err)}
          finally{forget(k)}
          return
        }
        show(k,to)
        try{
          const note=await send(e,to)
          saved=true
          // Host answers which note it is: the draft written over in place (撤回 writes the words back), or a new one (撤回
          // deletes it) — also over a change that went out or was answered, which Host keeps as it was.
          setOffer({id:'retext'+note.id+performance.now(),kind:'retext',source:note.id!==draft?.id?'clapperboard-note:'+note.id:'',act:()=>takeBack({e,note,made:note.id!==draft?.id,k})})
          await refresh()
        }catch(err){
          // He may be on another cut or film by now: the words wait under the one they were written on.
          if(!moved(err)){if(!saved)retextOwe(cutKey,line,{to,frame:e.frame,at:hot.current=performance.now()});fail(err)}
        }
        finally{forget(k)}
      }
      return div('cb-retext',seen.map(x=>{
        const now=nowOf(shot.id,x.id),writing=edit?.line===x.id,style=retextStyle(x.box),c=coverOf(x.id)
        const size=v.size||[video.current?.videoWidth||1,video.current?.videoHeight||1]
        const to=(writing&&edit.typed)||now||x.text
        const p=(writing||now!=null)&&retextLayout(size,{...x,to},retextLayout.ctx??=document.createElement('canvas').getContext('2d'))
        const preview=p&&retextPreviewStyle(p,size[1])
        return h(Fragment,{key:x.id},
          p&&!p.tag&&h('i',{className:'cb-retext-cover',style:c?{...style,'--c':'linear-gradient(90deg,'+c[0]+','+c[1]+')'}:style}),
          !writing&&!off&&h('button',{type:'button',className:'cb-retext-hit',style,'aria-label':now??x.text,ref:b=>{hits.current[x.id]=b},
            onKeyDown:ev=>{if(ev.key==='Enter'||ev.key===' ')ev.stopPropagation()},
            onClick:()=>setEditing(open(x))}),
          // Hovered, a changed line is framed round its new words; an untouched one round its box.
          now!=null&&!writing?h('span',{key:'n'+now,className:'cb-retext-new','data-tag':p.tag,style:preview},p.words):
            !writing&&!off&&h('i',{className:'cb-retext-box',style}),
          writing&&h(RetextField,{key:'w'+(edit.at||''),was:now??x.text,focus:!edit.at||edit.at===hot.current,style:p.tag?{...preview,background:'rgba(11,11,13,.85)'}:preview,start:to,keep:(text,back)=>keep(edit,text,back),
            cancel:back=>{setEditing(null);retextOwe(cutKey,retextKey(shot.id,x.id));if(back)refocus.current=x.id}}))
      }))
    }
    // A cell whose shot has a line he changed on this cut: a small red T at its bottom left, before the pick's stamps.
    function retextMark(film,label,shotId){
      return retextSeen.film===film&&retextSeen.label===label&&retextSeen.shots.has(shotId)&&
        h('span',{className:'cb-retext-mark',role:'img',title:t('你改过这个镜头里的字'),'aria-label':t('你改过这个镜头里的字')},icon('retext'))
    }
    STYLES.push(`
 .cb-retext{position:absolute;inset:0;container-type:size;pointer-events:none}
 .cb-retext>*{position:absolute;margin:0}
 .cb-retext-cover,.cb-retext-box{left:calc(var(--x)*100%);top:calc(var(--y)*100%);width:calc(var(--w)*100%);height:calc(var(--h)*100%)}
 .cb-retext-cover{border-radius:4px;corner-shape:round;background:var(--c,color-mix(in srgb,var(--stage) 62%,transparent));
  filter:blur(1.5px);animation:cb-retext-in 140ms var(--curve)}
 .cb-retext-box{border-radius:4px;corner-shape:round;box-shadow:0 0 0 2px var(--blue);background:color-mix(in srgb,var(--black) 18%,transparent);
  opacity:0;transition:opacity 140ms var(--curve)}
 .cb-view .cb-retext-hit{pointer-events:auto;min-height:0;padding:0;border:0;border-radius:4px;background:none!important;transform:none!important;
  cursor:text;width:max(44px,calc(var(--w)*100cqw));height:max(44px,calc(var(--h)*100cqh));
  left:clamp(0px,calc((var(--x) + var(--w)/2)*100cqw - max(22px,var(--w)*50cqw)),calc(100cqw - max(44px,var(--w)*100cqw)));
  top:clamp(0px,calc((var(--y) + var(--h)/2)*100cqh - max(22px,var(--h)*50cqh)),calc(100cqh - max(44px,var(--h)*100cqh)))}
 .cb-view .cb-retext-hit:focus-visible{outline:none}
 .cb-retext-hit:is(:hover,:focus-visible)+.cb-retext-box{opacity:1}
 .cb-retext-hit:is(:hover,:focus-visible)+.cb-retext-new{box-shadow:inset -3px 0 #FF4F3A,0 0 0 2px var(--blue)}
 .cb-retext-new,.cb-retext-field{left:calc(var(--x)*100%);top:calc(var(--y)*100%);width:calc(var(--w)*100%);height:calc(var(--h)*100%);
  box-sizing:border-box;padding:0;font-weight:400;line-height:calc(var(--h)*100cqh);overflow:hidden;
  color:var(--white);white-space:pre;text-shadow:0 0 .08em var(--black);
  border-radius:4px;corner-shape:round}
 .cb-retext [data-tag]{background:rgba(11,11,13,.85)}
 .cb-retext-new{box-shadow:inset -3px 0 #FF4F3A;transition:box-shadow 140ms var(--curve);animation:cb-retext-in 200ms var(--curve)}
 .cb-retext-field{pointer-events:auto;outline:2px solid var(--blue);caret-color:#FF4F3A;cursor:text;user-select:text;-webkit-user-select:text;
  animation:cb-retext-in 140ms var(--curve)}
 @keyframes cb-retext-in{from{opacity:0;transform:scale(1.04)}}
 .cb-retext-mark{position:absolute;z-index:3;left:6px;bottom:6px;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;
  corner-shape:round;background:#FF4F3A;color:var(--white);pointer-events:none;animation:cb-pop 200ms var(--curve)}
 .cb-retext-mark svg{width:14px;height:14px}
 .cb-cell:has(>.cb-retext-mark) .cb-pick-stamps{left:31px}
`)
    // Before and after, one shot at a time: each side plays only its own take of the shot under the playhead. The shorter
    // take rests on its last frame, a little dimmed; while playing, this cut waits there until the old take is done.
    function Compare({film,base,video,playing,shots,v,hold,stop,close}){
      const old=useRef(),[split,move]=useState(50),[error,fail]=useState(false),[rest,setRest]=useState('')
      const {data}=useLoad('shots',{film,version:base.label})
      useEffect(()=>()=>{if(hold.current){hold.current=false;video.current?.play().catch(()=>{})}},[])
      useEffect(()=>{
        const a=video.current,b=old.current
        if(!data)return
        const fa=v.fps,fb=base.fps,half=.5/fb,next=(list,s)=>list.find(x=>x.start===s.end)?.id
        // The shot under this cut's playhead, read from the video itself, and the same shot in the old cut. Times sit inside
        // a frame, never on its edge. `flows`: same length and the same shot next on both sides, so the old one runs on.
        function take(time){
          const f=Math.floor(time*fa+1e-6),s=shots.find(x=>x.start<=f&&x.end>f),o=s&&data.shots.find(x=>x.id===s.id)
          return o&&{s,o,lastA:(s.end-1+.35)/fa,lastB:(o.end-1+.35)/fb,longer:(o.end-o.start)/fb>(s.end-s.start)/fa,
            flows:s.end-s.start===o.end-o.start&&!!next(shots,s)&&next(shots,s)===next(data.shots,o)}
        }
        const seekB=time=>{if(Math.abs(b.currentTime-time)>.001)b.currentTime=time}
        let over='',prev=null,ha,hb
        function stay(k){over=k.s.id;b.pause();seekB(k.lastB)}
        function wait(k){
          hold.current=true;a.pause()
          const at=k.o.start/fb+Math.max(0,a.currentTime-k.s.start/fa)
          if(b.currentTime<k.o.start/fb-half||b.currentTime>k.lastB+half)b.currentTime=Math.min(at,k.lastB)
          if(Math.abs(a.currentTime-k.lastA)>.001)a.currentTime=k.lastA
          setRest('a');b.play().catch(go)
        }
        function go(){if(hold.current){hold.current=false;setRest('');a.play().catch(()=>{})}}
        // Something else paused the old cut while this one waited for it (the page hid the board, say): that is a stop.
        function lost(){if(hold.current)stop()}
        // While playing: wait on the last frame of a shot whose old take is longer. A late frame callback can let this cut run
        // into its next shot first; then it goes back to that last frame and waits all the same.
        function due(k){
          const gone=prev&&k?.s.id!==prev.s.id&&prev.longer&&b.currentTime>=prev.o.start/fb&&b.currentTime<prev.lastB-half&&prev
          prev=k
          const w=gone||k?.longer&&a.currentTime>=(k.s.end-2)/fa-.001&&b.currentTime<k.lastB-half&&k
          if(w)wait(w)
          return !!w
        }
        function align(){
          if(hold.current)return
          const k=take(a.currentTime),moved=k?.s.id!==prev?.s.id
          if(!a.paused&&due(k))return
          if(!k){b.pause();return setRest('b')}
          const time=k.o.start/fb+Math.max(0,a.currentTime-k.s.start/fa)
          if(a.paused){
            over='';prev=null;b.pause()
            // Stopped while this cut was waiting: the old take stays where it got to.
            if(k.longer&&a.currentTime>=k.lastA-.5/fa&&b.currentTime>time+half&&b.currentTime<=k.lastB+.001)return setRest('a')
            seekB(Math.min(time,k.lastB));return setRest(time>k.lastB+half?'b':'')
          }
          if(over===k.s.id||!k.flows&&time>=k.lastB-half){stay(k);return setRest(time>k.lastB+half?'b':'')}
          setRest('')
          // A new shot starts on both sides together; within a shot the two may drift by a frame.
          if(Math.abs(time-b.currentTime)>(moved?half:2*half))b.currentTime=time
          if(b.paused)b.play().catch(()=>{})
        }
        // Frame by frame while playing, so neither side shows a frame of its next shot.
        function edgeA(){
          if(!a.paused)align()
          ha=a.requestVideoFrameCallback(edgeA)
        }
        function edgeB(_,meta){
          const k=!b.paused&&take(a.currentTime)
          if(k&&(hold.current||!k.flows)&&meta.mediaTime>=(k.o.end-2)/fb-.001){stay(k);go()}
          hb=b.requestVideoFrameCallback(edgeB)
        }
        align()
        ha=a.requestVideoFrameCallback(edgeA);hb=b.requestVideoFrameCallback(edgeB)
        b.addEventListener('pause',lost)
        const events=['seeked','seeking','timeupdate','play','pause']
        events.forEach(name=>a.addEventListener(name,align))
        return ()=>{
          events.forEach(name=>a.removeEventListener(name,align))
          b.removeEventListener('pause',lost)
          a.cancelVideoFrameCallback(ha);b.cancelVideoFrameCallback(hb)
        }
      },[data,shots,base.label,base.fps,v.fps,playing])
      const veil=(side,clip)=>h('i',{className:'cb-veil'+(rest===side?' on':''),style:{clipPath:clip},'aria-hidden':true})
      return group(h('video',{ref:old,src:media(film,base.label),muted:true,playsInline:true,className:'cb-before',
        onError:()=>fail(true),style:{clipPath:'inset(0 '+(100-split)+'% 0 0)'}}),
        close&&btn(icon('close'),close,'cb-tool cb-compare-x',{title:t('关闭'),'aria-label':t('关闭')}),
        error?div('cb-error',t('成片不在了')):group(
          veil('b','inset(0 '+(100-split)+'% 0 0)'),veil('a','inset(0 0 0 '+split+'%)'),
          span('cb-side',t('上一版')),span('cb-side after',t('这一版')),
          h('div',{className:'cb-divider',style:{left:split+'%'}},icon('swap')),
          h('input',{className:'cb-split',type:'range',min:0,max:100,step:.1,'aria-label':t('前后对比'),value:split,onChange:e=>move(+e.target.value)})))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-view .cb-compare-x{position:absolute;z-index:3;right:8px;top:8px;border-radius:50%;background:rgba(10,10,12,.72);color:var(--ink)}
 .cb-view .cb-compare-x:hover{background:var(--raise-2)}
 .cb-view .cb-frame:has(.cb-compare-x) .cb-side{top:19px}
 .cb-view .cb-frame:has(.cb-compare-x) .cb-side.after{right:60px}
}
`)
    // Preview one take per span. Keep the original study selections intact for the director.
    function tryFromStudy(study,plan,picks){
      const duration=study?.duration,beats=plan?.beats
      if(!Number.isFinite(duration)||duration<=0||!Array.isArray(beats))return null
      const cuts=[],takes=[]
      let selected=false,partial=false
      for(const [i,beat] of beats.entries()){
        const start=beat?.start
        if(!Number.isFinite(start)||start<0||start>=duration||(i&&start<=beats[i-1].start))return null
        if(!i&&start>0){cuts.push(0);takes.push(0)}
        // flipAspect stores click order. studyChoices orders tags for the written brief instead.
        const tags=Array.isArray(picks?.[i])?picks[i].filter(tag=>studyAspects.includes(tag)):[]
        if(tags.length)selected=true
        if(tags.some(tag=>tag!==tags[0]))partial=true
        const take=tags.length?studyAspects.indexOf(tags[0]):0
        if(takes.at(-1)===take)continue
        if(takes.length===8){partial=true;continue}
        cuts.push(start/duration);takes.push(take)
      }
      if(!selected)return null
      cuts.push(1)
      // Match TryScreen's minimum after merging. Reserve space for every remaining take.
      const min=.05
      for(let i=1;i<takes.length;i++){
        const next=Math.min(1-(takes.length-i)*min,Math.max(cuts[i-1]+min,cuts[i]))
        if(Math.abs(next-cuts[i])>1e-9){cuts[i]=next;partial=true}
      }
      const result={cuts,picks:takes}
      if(partial)result.partial=true
      return result
    }
    // One button for the parts: with the playhead at a cut it takes that cut out (the part keeps the take on its left),
    // anywhere else it cuts there. null: there is no room, or there are eight parts already.
    const TRY_MIN=.05
    function tryKnife({cuts,picks},pos,running=false){
      const n=Math.max(0,cuts.findIndex((end,i)=>i>0&&(end>pos+1e-9||end===1))-1)
      const near=running?-1:cuts.findIndex((c,i)=>i>0&&i<cuts.length-1&&Math.abs(c-pos)<TRY_MIN/2)
      if(near>0)return {join:true,at:cuts[near],cuts:cuts.filter((_,i)=>i!==near),picks:picks.filter((_,i)=>i!==near)}
      const lo=cuts[n]+TRY_MIN,hi=cuts[n+1]-TRY_MIN
      if(picks.length>=8||lo>hi+1e-9)return null
      // At the very start or end of a part he has not said where: the middle.
      const at=running||pos>cuts[n]+TRY_MIN/2&&pos<cuts[n+1]-TRY_MIN/2?Math.max(lo,Math.min(pos,hi)):(lo+hi)/2
      return {join:false,at,cuts:[...cuts.slice(0,n+1),at,...cuts.slice(n+1)],picks:[...picks.slice(0,n+1),picks[n],...picks.slice(n+1)]}
    }
    const tryInputWords={
      '放进两三段视频':'Put in two or three clips','再放一段就能挑':'Add one more clip to start picking','选视频':'Choose clips','再放一段':'Add a clip',
      '用《纸飞机》样片试试':'Try the Paper Plane clips',
      '拍法名称':'Look name','拍法 {n}':'Look {n}',
      '保存拍法':'Save look','只保存剪点和每段的选择，不含素材。':'Save cut points and clip choices only, without media.',
      '已存满 24 种拍法':'All 24 looks are in use','查找拍法':'Find a look','没有匹配的拍法':'No matching looks',
      '套用拍法':'Apply look','套用':'Apply'
    }
    Object.assign(en,tryInputWords)
    Object.assign(zh,Object.fromEntries(Object.keys(tryInputWords).map(k=>[k,k])))
    const TRY_FILES='.mp4,.mov,video/mp4,video/quicktime'

    // Before there are two clips there is nothing to pick from: the clip he has, and the one button that adds the rest.
    function TryStart({urls,add,busy,demo}){
      const files=useRef(),have=urls.filter(Boolean)
      return div('cb-try-start',h('strong',null,t(have.length?'再放一段就能挑':'放进两三段视频')),
        have.map(src=>h('video',{key:src,src,preload:'metadata',playsInline:true,muted:true,'aria-hidden':true})),
        btn(t(have.length?'再放一段':'选视频'),()=>files.current.click(),'cb-primary',{disabled:busy}),
        h('input',{ref:files,hidden:true,type:'file',multiple:true,accept:TRY_FILES,disabled:busy,'aria-label':t('选视频'),
          onChange:e=>{const list=[...e.target.files];e.target.value='';add(list)}}),
        demo&&btn(t('用《纸飞机》样片试试'),demo,'cb-try-quiet',{disabled:busy}))
    }

    function TryLooks({looks,apply,save,busy,name,rename}){
      const [query,search]=useState('')
      // Only clear the draft when a saved look arrives. An unsuccessful save leaves it editable.
      useEffect(()=>{search('')},[looks.length])
      const full=looks.length>=24,searchable=looks.length>10
      const shown=searchable?looks.filter(look=>match(look.title,query)):looks
      let n=looks.length+1,fallback=t('拍法 {n}').replace('{n}',n)
      while(looks.some(look=>look.title===fallback))fallback=t('拍法 {n}').replace('{n}',++n)
      function store(){if(!busy&&!full)save(name.trim()||fallback)}
      function row(look){
        const letters=look.picks.map(i=>'ABC'[i])
        const label=t('套用拍法')+' · '+look.title+' · '+letters.join(' ')
        return btn(group(cut(look.title),h('span',{className:'cb-try-look-strip','aria-hidden':true},
          letters.map((letter,i)=>h('span',{key:i,style:{flexGrow:look.cuts[i+1]-look.cuts[i]}},letter))),
          span('cb-try-look-apply',t('套用'))),()=>apply(look),'cb-try-look-row',{key:look.id,title:label,'aria-label':label,disabled:busy})
      }
      const hint=t('只保存剪点和每段的选择，不含素材。')
      return div('cb-try-look',full?span('cb-local-hint',t('已存满 24 种拍法')):
        save&&div('cb-try-look-save',h('input',{type:'text',value:name,placeholder:fallback,maxLength:40,'aria-label':t('拍法名称'),disabled:busy,
          onChange:e=>rename(e.target.value.replace(/[\x00-\x1f\x7f-\x9f]/g,'')),onKeyDown:e=>{
            if(e.key==='Enter'&&!e.nativeEvent?.isComposing&&!e.repeat){e.preventDefault();store()}
          }}),btn(t('保存拍法'),store,'cb-try-quiet',{title:hint,'aria-description':hint,disabled:busy})),
        searchable&&h('input',{type:'search',value:query,disabled:busy,'aria-label':t('查找拍法'),placeholder:t('查找拍法'),onChange:e=>search(e.target.value)}),
        shown.map(row),searchable&&!shown.length&&span('cb-local-hint',t('没有匹配的拍法')))
    }

    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-try-start{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:16px}
 .cb-try-start strong{font-size:22px;line-height:28px;font-weight:600;text-align:center}
 .cb-try-start video{display:block;max-width:100%;height:min(40cqh,240px);border-radius:12px;background:var(--well);object-fit:contain}
 .cb-try .cb-try-quiet{padding:0 12px;font-size:14px;font-weight:500;color:var(--sub);white-space:nowrap}
 .cb-try .cb-try-quiet:not(:disabled):hover{color:var(--ink)}
 .cb-try-look{display:grid;gap:4px}
 .cb-try-look-save{display:flex;align-items:center;gap:8px}
 .cb-try-look-save button,.cb-try-look-apply{flex:none;white-space:nowrap}
 .cb-try-look .cb-try-look-save input{flex:1;margin:0;font-size:14px;background:var(--well)}
 .cb-try-look input::placeholder{color:var(--sub)}
 .cb-try-look button.cb-try-look-row{display:flex;width:100%;gap:8px;padding:0 8px;text-align:left;font-size:14px}
 .cb-try-look-row .cut{flex:1}
 .cb-try-look-apply{color:var(--sub);font-size:13px}
 .cb-try-look-strip{display:flex;flex:none;width:112px;gap:2px;font-size:13px;color:var(--sub)}
 .cb-try-look-strip>span{flex-basis:0;min-width:12px;line-height:20px;background:var(--raise-2);text-align:center;border-radius:4px}
}
`)
    // Pick by looking: the film as a table of pictures. A column is a part, a row is a clip, and the picture he keeps is
    // ringed. The large picture above always plays what he has picked, so there is nothing to combine before watching.
    for(const [key,value] of Object.entries({
      '每段留哪一段视频':'Which clip each part keeps','这段留 {v}':'Keep {v} for this part','{v} 版':'Take {v}',
      '在这里切开':'Cut here','去掉这个剪点':'Remove this cut','不能再切了':'No room for another cut','第 {n} 个剪点，左右拖':'Cut {n}: drag left or right',
      '这段视频没播出来，点一下重试':'Could not play this clip. Click to retry.','换掉 {v} 版':'Replace take {v}'
    })){zh[key]=key;en[key]=value}
    Object.assign(paths,{knife:'M12 3v18M8 7H3v10h5M16 7h5v10h-5',join:'M8 7H3v10h5M16 7h5v10h-5M8 12h8'})

    // One still of each take in the middle of each part, drawn from the clips themselves. One hidden player per take walks
    // its parts in turn; a still already drawn is kept, so moving one cut redraws only its two neighbours.
    function useTakeStills(urls,durations,cuts){
      const [stills,put]=useState({}),done=useRef(new Map())
      const mids=cuts.slice(1).map((end,i)=>Number(((cuts[i]+end)/2).toFixed(3)))
      useEffect(()=>{
        let live=true
        const players=urls.map((src,i)=>{
          const todo=mids.filter(p=>!done.current.has(i+':'+p))
          if(!src||!todo.length)return null
          const el=document.createElement('video')
          el.muted=true;el.preload='auto';el.playsInline=true
          const next=()=>{if(live&&todo.length)el.currentTime=todo[0]*durations[i]}
          el.onloadeddata=next
          el.onseeked=()=>{
            if(!live||!todo.length||!el.videoWidth)return
            const c=document.createElement('canvas'),k=Math.min(1,320/Math.max(el.videoWidth,el.videoHeight)),p=todo.shift()
            c.width=Math.round(el.videoWidth*k);c.height=Math.round(el.videoHeight*k)
            try{c.getContext('2d').drawImage(el,0,0,c.width,c.height);done.current.set(i+':'+p,c.toDataURL('image/jpeg',.8))}catch{}
            put(Object.fromEntries(done.current));next()
          }
          el.src=src
          return el
        })
        return ()=>{live=false;players.forEach(el=>{if(el){el.onseeked=el.onloadeddata=null;el.removeAttribute('src');el.load()}})}
      },[mids.join(','),urls.join(' ')])
      return (i,n)=>stills[i+':'+mids[n]]
    }
    function TryScreen(props){
      // Another clip starts a new viewing session. A pick, a cut or a saved look does not.
      return h(TryScreenPlayer,{key:JSON.stringify(props.urls),...props})
    }
    // urls and durations keep the places A, B, C; an empty place is null and never picked (66-try.js sees to it).
    function TryScreenPlayer({urls,durations,cuts,picks,change,busy,swap}){
      const videos=useRef([]),active=useRef(picks[0]),drag=useRef(null),line=useRef()
      const [take,setTake]=useState(picks[0]),[visible,show]=useState(-1),[pos,move]=useState(0),[ar,shape]=useState(16/9)
      const [playing,play]=useState(false),[part,watch]=useState(null),[muted,mute]=useState(false)
      const [failed,fail]=useState(false),[draft,preview]=useState(null)
      const points=draft||cuts,rows=[0,1,2].filter(i=>urls[i]),name=i=>t('{v} 版').replace('{v}','ABC'[i])
      const still=useTakeStills(urls,durations,cuts)
      // Like the renderer, use A's clock throughout. A cut stays at one time even if B or C is longer.
      const second=p=>Number((p*durations[0]).toFixed(1))
      const at=p=>Math.max(0,points.findIndex((end,i)=>i>0&&(end>p+1e-9||end===1))-1)
      const here=at(pos),master=()=>videos.current[0],video=()=>videos.current[active.current]
      const fraction=()=>master()?.readyState?limit(master().currentTime/durations[0],0,1):pos
      // How far a picture may run from A's clock before it is put right: 50 ms on A's timeline.
      const slack=i=>.05*durations[i]/durations[0]
      function seek(el,time,tolerance=.0001){if(Math.abs(el.currentTime-time)>tolerance)el.currentTime=time}
      function pauseAll(){videos.current.forEach(el=>el?.pause());play(false);watch(null)}
      function reveal(el){
        if(el===video()&&!el.seeking&&el.readyState>=2)show(active.current)
      }
      function problem(el){if(el===master()||el===video()){pauseAll();fail(true)}}
      function stopped(e){
        const el=e.currentTarget
        if(el!==master()||!el.paused)return
        const p=el.ended?1:fraction()
        pauseAll();move(p)
        if(video()!==el)seek(video(),p*durations[active.current])
      }
      function start(el){
        if(el.paused)el.play().catch(err=>{if(err.name!=='AbortError')problem(el)})
      }
      // A always supplies the clock and sound. A null position changes the picture without seeking A.
      function view(i,p,run=false,only=null){
        const a=master()
        if(!run)a.pause()
        if(video()!==a&&(i!==active.current||!run))video().pause()
        active.current=i
        const el=video()
        setTake(i);watch(only);play(run);fail(false)
        if(a.error||el.error)return problem(a.error?a:el)
        const moved=p!=null
        if(moved)seek(a,p*durations[0])
        else p=fraction()
        move(p)
        if(el!==a)seek(el,p*durations[i],run&&!moved?slack(i):.0001)
        reveal(el)
        if(!run)return
        start(a)
        if(el!==a){
          const rate=durations[i]/durations[0]
          // Some engines reject or clamp extreme rates. Leave that player paused and seek it from tick().
          try{el.playbackRate=rate;if(Math.abs(el.playbackRate-rate)<.00001)return start(el)}catch{}
          el.pause()
        }
      }
      function toggle(){
        if(failed){(master().error?master():video()).load();return view(take,pos,true)}
        if(playing)return view(take,null)
        const p=pos>=1?0:pos
        view(picks[at(p)],p,true)
      }
      // Pressing a picture keeps it and plays that part from its start, whether or not it was the one kept before.
      function keep(n,i){
        if(busy)return
        view(i,cuts[n],true,n)
        if(picks[n]!==i)change({cuts,picks:picks.map((v,j)=>n===j?i:v)})
      }
      // The media clock, not elapsed wall time, determines the end of a segment (including after a stall).
      useEffect(()=>{
        if(!playing)return
        const a=master(),el=video(),end=part==null?1:cuts[part+1]
        if(end==null)return view(take,fraction())
        let id,last=0
        // The next part's picture waits on its first frame, so the change of clip lands on the cut.
        if(part==null){
          const n=at(fraction())+1,next=picks[n],ahead=videos.current[next]
          if(next!=null&&next!==take&&next!==0)seek(ahead,cuts[n]*durations[next],slack(next))
        }
        function tick(now){
          if(el!==video()||a.paused)return
          const p=fraction()
          if(part==null&&picks[at(p)]!==take)return view(picks[at(p)],null,true)
          if(part!=null&&end<1&&p>=end)return view(take,Math.max(cuts[part],end-.001/durations[0]))
          // Correct drift. Do not interrupt a pending seek or a slow decoder.
          if(el!==a&&!el.seeking)seek(el,p*durations[take],el.paused?.004:slack(take))
          if(now-last>=50){move(p);last=now}
          id=requestAnimationFrame(tick)
        }
        id=requestAnimationFrame(tick)
        return ()=>cancelAnimationFrame(id)
      },[playing,take,part,cuts.join(','),picks.join(','),durations[0],durations[take]])
      // A step back or a saved look changes the picks under a paused picture: show what is kept there now.
      useEffect(()=>{if(!playing&&!drag.current&&picks[at(pos)]!==active.current)view(picks[at(pos)],pos)},[picks.join(','),cuts.join(',')])
      useLayoutEffect(()=>{
        const els=videos.current.slice()
        return ()=>els.forEach(v=>v?.pause())
      },[])

      const knife=tryKnife({cuts,picks},pos,playing)
      function slice(){
        if(busy||!knife)return
        view(knife.picks[Math.max(0,knife.cuts.findIndex((end,i)=>i>0&&(end>knife.at+1e-9||end===1))-1)],knife.at)
        change({cuts:knife.cuts,picks:knife.picks})
      }
      // During a drag only the local clock and ranges move. Letting go commits once, an arrow key at once.
      function adjust(i,p){
        const next=cuts.slice()
        next[i]=Number(limit(p,cuts[i-1]+TRY_MIN,cuts[i+1]-TRY_MIN).toFixed(4))
        view(picks[i],next[i])
        return next
      }
      function grab(i,e){
        if(busy||e.button)return
        e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId)
        const b=line.current.getBoundingClientRect()
        // Keep the offset between the pointer and the cut, so pressing a handle off its middle does not move it.
        drag.current={i,base:cuts.join(','),left:b.left+e.clientX-(b.left+cuts[i]*b.width),width:b.width}
      }
      function pull(e){
        const d=drag.current
        if(!d)return
        d.next=adjust(d.i,(e.clientX-d.left)/d.width);preview(d.next)
      }
      function finish(cancel){
        const d=drag.current
        drag.current=null;preview(null)
        if(!cancel&&!busy&&d?.next&&d.base===cuts.join(',')&&d.next.join(',')!==d.base)change({cuts:d.next,picks})
      }
      function step(i,e){
        const by={ArrowLeft:-1,ArrowRight:1}[e.key]
        if(!by||busy)return
        e.preventDefault()
        const next=adjust(i,cuts[i]+by*(e.shiftKey?1:.1)/durations[0])
        if(next[i]!==cuts[i])change({cuts:next,picks})
      }
      const action=t(failed?'重试':playing?'暂停':'播放'),knifeLabel=t(!knife?'不能再切了':knife.join?'去掉这个剪点':'在这里切开')
      return h('div',{className:'cb-try-screen'+(ar<1?' tall':''),style:{'--ar':ar,'--rows':rows.length}},
        btn(group(rows.map(i=>h('video',{key:i,ref:el=>{videos.current[i]=el},src:urls[i],preload:'auto',playsInline:true,muted:i!==0||muted,
          'aria-hidden':true,style:{opacity:visible===i?1:0},onLoadedMetadata:e=>{const v=e.currentTarget;if(i===0&&v.videoWidth)shape(v.videoWidth/v.videoHeight)},
          onLoadedData:e=>reveal(e.currentTarget),onSeeked:e=>reveal(e.currentTarget),
          onCanPlay:e=>reveal(e.currentTarget),onError:e=>problem(e.currentTarget),onPause:stopped,onEnded:stopped})),
          failed&&span('cb-try-status',t('这段视频没播出来，点一下重试'))),
          toggle,'cb-try-picture',{'aria-label':name(take)+' · '+action}),
        div('cb-try-transport',btn(h(PlayIcon,{playing}),toggle,'cb-tool',{title:action,'aria-label':action}),
          div('cb-try-seek',h('input',{type:'range',min:0,max:1,step:.0001,value:pos,'aria-label':t('进度'),'aria-valuetext':second(pos)+' / '+second(1)+t('秒'),
            onChange:e=>{const p=+e.target.value;view(picks[at(p)],p)}}),
            h('div',{className:'cb-try-cuts',ref:line},points.slice(1,-1).map((p,k)=>h('button',{key:k,type:'button',className:'cb-try-cut',role:'slider',
              style:{left:p*100+'%'},'aria-label':t('第 {n} 个剪点，左右拖').replace('{n}',k+1),title:t('第 {n} 个剪点，左右拖').replace('{n}',k+1),
              'aria-valuemin':second(points[k]),'aria-valuemax':second(points[k+2]),'aria-valuenow':second(p),
              onPointerDown:e=>grab(k+1,e),onPointerMove:pull,onPointerUp:()=>finish(false),onPointerCancel:()=>finish(true),onKeyDown:e=>step(k+1,e)})))),
          h('time',null,time(pos*durations[0])+' / '+time(durations[0])),
          btn(icon(knife?.join?'join':'knife'),slice,'cb-tool',{title:knifeLabel,'aria-label':knifeLabel,disabled:!knife}),
          tool(muted?'mute':'volume',muted?'声音':'静音',()=>mute(!muted))),
        h('div',{className:'cb-try-table',role:'group','aria-label':t('每段留哪一段视频'),style:{'--parts':picks.length}},
          h('i'),picks.map((_,n)=>h('time',{key:n,'aria-current':here===n?'time':undefined},second(points[n])+'–'+second(points[n+1])+t('秒'))),
          rows.map(i=>h(Fragment,{key:i},
            btn('ABC'[i],()=>swap(i),'cb-try-letter',{title:t('换掉 {v} 版').replace('{v}','ABC'[i]),'aria-label':t('换掉 {v} 版').replace('{v}','ABC'[i]),disabled:busy}),
            picks.map((v,n)=>{
              const src=still(i,n),title=t('这段留 {v}').replace('{v}',name(i))
              return h('button',{key:n,type:'button',className:'cb-choose',disabled:busy,'aria-pressed':i===v,title,
                'aria-label':second(points[n])+'–'+second(points[n+1])+t('秒')+' · '+title,onClick:()=>keep(n,i)},
                src&&h('img',{src,alt:'',draggable:false}),i===v&&span('cb-choose-on',icon('check')))
            }))),
          // Two clips: the third place is one press away, where its letter will be.
          rows.length<3&&btn(icon('add'),()=>swap(null),'cb-try-letter',{title:t('再放一段'),'aria-label':t('再放一段'),disabled:busy})))
    }

    // .cb-choose is the one picture he presses to choose, wherever he chooses by looking (the takes on the strip and the
    // sample wall use it too). Chosen: a blue ring and a blue check. Not chosen: exactly as it is, so colours can be judged.
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 button.cb-choose,button.cb-choose:not(:disabled):hover{position:relative;display:block;width:100%;height:auto;min-width:0;min-height:0;padding:0;
  aspect-ratio:var(--ar,16/9);border-radius:8px;background:var(--well);transform:none;opacity:1}
 .cb-choose>:is(img,video){display:block;width:100%;height:100%;object-fit:contain;border-radius:inherit}
 button.cb-choose[aria-pressed=true]{box-shadow:0 0 0 2px var(--accent)}
 .cb-choose>.cb-choose-on{position:absolute;right:4px;bottom:4px;width:20px;height:20px;display:grid;place-items:center;border-radius:50%;background:var(--accent);color:var(--white)}
 .cb-choose-on svg{width:12px;height:12px;stroke-width:3}

 .cb-try-screen{--row:clamp(48px,12cqh,112px);--tile:calc(var(--row) * var(--ar));display:grid;grid-template-columns:minmax(0,1fr);gap:8px;font-size:14px}
 .cb-try-screen button.cb-try-picture{position:relative;display:block;justify-self:center;overflow:hidden;padding:0;border-radius:12px;background:var(--well);transform:none;opacity:1;
  aspect-ratio:var(--ar);width:min(100%,calc((100cqh - var(--rows) * (var(--row) + 8px) - 100px) * var(--ar)))}
 .cb-try-picture video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none}
 .cb-try-status{position:absolute;left:50%;top:50%;translate:-50% -50%;width:max-content;max-width:calc(100% - 32px);padding:8px 12px;background:var(--raise);border-radius:8px;white-space:normal}
 .cb-try-screen time{font-size:13px;line-height:20px;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--sub)}
 .cb-try-transport{display:flex;align-items:center;gap:4px}
 .cb-try-seek{position:relative;flex:1;height:44px}
 .cb-try .cb-try-seek input[type=range]{position:absolute;inset:0;padding:0;margin:0;width:100%;height:44px;min-height:0;cursor:pointer;background:none;box-shadow:none;accent-color:var(--ink)}
 .cb-try-cuts{position:absolute;inset:0 8px;pointer-events:none}
 .cb-try-cuts button.cb-try-cut,.cb-try-cuts button.cb-try-cut:hover{position:absolute;top:28px;width:44px;height:44px;min-height:0;margin-left:-22px;padding:0;background:none;border-radius:8px;
  pointer-events:auto;cursor:ew-resize;touch-action:none;transform:none;opacity:1;z-index:1}
 .cb-try-cut::before{content:'';position:absolute;left:21px;top:-14px;width:2px;height:18px;background:var(--ink);pointer-events:none}
 .cb-try-cut::after{content:'';position:absolute;left:16px;top:2px;width:12px;height:12px;border-radius:50%;background:var(--ink);transition:scale 140ms var(--curve)}
 .cb-try-cut:is(:hover,:focus-visible,:active)::after{scale:1.35}
 .cb-try-table{display:grid;grid-template-columns:44px repeat(var(--parts),minmax(max(44px,calc(var(--tile) * .6)),var(--tile)));justify-content:center;align-items:center;gap:8px;padding:0 2px 2px;overflow-x:auto;scrollbar-width:thin}
 .cb-try-table time{text-align:center;overflow:hidden;text-overflow:ellipsis}
 .cb-try-table time[aria-current]{color:var(--ink);font-weight:600}
 .cb-try-table button.cb-try-letter{position:sticky;left:0;z-index:1;width:44px;padding:0;font-size:14px;font-weight:600;color:var(--sub);background:var(--stage);border-radius:8px}
 .cb-try-letter svg{width:20px;height:20px}
 .cb-try-table button.cb-try-letter:not(:disabled):hover{color:var(--ink);background:var(--raise)}
 /* An upright film: its picture takes the height on the left and the table stands beside it. */
 .cb-try-screen.tall{grid-template-columns:auto minmax(0,1fr);gap:8px 16px;--row:calc((100cqh - 100px) / var(--rows) - 8px)}
 .tall button.cb-try-picture{width:auto;height:min(100cqh - 56px,calc(min(48cqw,100cqw - 276px) / var(--ar)))}
 .tall .cb-try-transport{grid-area:2/1/3/3}
 .tall .cb-try-table{grid-area:1/2;align-content:start;grid-template-columns:44px repeat(var(--parts),minmax(56px,var(--tile)));justify-content:start}
 @container try-room (width < 460px){.cb-try-transport>time{display:none}}
}
`)
    const tryWords={
      '挑着拼成一条':'Pick the best parts','用作这部片':'Use as this film','用作新一版':'Use as a new version','下载合片':'Download the cut',
      '正在放进视频…':'Adding clips…','正在拼成一条…':'Putting it together…','正在放进片子…':'Adding to the film…','正在载入三版…':'Loading three takes…','正在保存…':'Saving…','正在读取…':'Loading…',
      '按参考分段':'Cut like the reference','用过的拍法':'Saved looks','撤销':'Undo','已保存拍法':'Look saved',
      '暂时读不到拍法库，仍可选片和下载。':'Saved looks are unavailable. You can still pick and download.',
      '长短不一样，都按 A 的长度放快或放慢。':'The clips differ in length. Each is sped up or slowed to match A.',
      '声音用 A 的，A 没有声音。':'Sound comes from A, and A has none.',
      '导演刚交了新的一版。你挑的都在，再按一次就排在它后面。':'The director just delivered a new version. Your picks are kept. Press again to add yours after it.',
      '别的窗口刚改过这里，已经换成最新的。':'This was just changed in another window. You now have the latest.',
      '一次最多三段，多的没有放。':'Three clips at most. The rest were left out.','已经有三段了。点左边的字母，换掉其中一段。':'There are three clips already. Press a letter on the left to replace one.',
      '{f} 放不进来：':'Could not add {f}: ','超过 32 MB，先截短一点。':'it is over 32 MB. Trim it first.','长度要在 1 到 60 秒之间。':'it must be 1 to 60 seconds long.',
      '格式不合适，用剪辑软件重新导出成 H.264 的 MP4 就行。':'its format does not work here. Export it again as an H.264 MP4.','这个文件读不出来，请换一个 MP4 或 MOV。':'the file cannot be read. Use another MP4 or MOV.',
      '{f} 没放进去，请再放一次。':'{f} was not added. Please add it again.','比平时慢，可以先去做别的，这里会接着做。':'This is slower than usual. You can do something else; it will carry on.',
      '这台电脑上还没有处理视频的工具。':'Video tools are not available here.','没有成功，你挑的都在，再试一次。':'That did not work. Your picks are kept. Please try again.',
      '打不开，请关掉再试。':'Could not open this. Close it and try again.'
    }
    Object.assign(en,tryWords)
    Object.assign(zh,Object.fromEntries(Object.keys(tryWords).map(k=>[k,k])))
    // What this page is still doing for a film (adding clips, combining, saving a pick). It goes on if he leaves the
    // screen; coming back waits for it, so he never edits over it. And the files that are already in, by film.
    // tryTold: what went wrong after he left, to say when he is back.
    const tryJobs=new Map(),tryHeld=new WeakMap(),tryTold=new Map()
    function tryJob(id,work){
      const job=Promise.allSettled([tryJobs.get(id),work]).then(()=>{if(tryJobs.get(id)===job)tryJobs.delete(id)})
      tryJobs.set(id,job)
      return work
    }
    const TRY_BYTES=32*1024*1024
    const tryFileError={try_too_large:'超过 32 MB，先截短一点。',try_duration:'长度要在 1 到 60 秒之间。',try_codec:'格式不合适，用剪辑软件重新导出成 H.264 的 MP4 就行。',try_invalid:'这个文件读不出来，请换一个 MP4 或 MOV。'}
    // head: the film's newest version when he opened this (null: none yet). ready: the combined cut went in as the next one.
    // seed: clips he already chose in the start box; they fill A, B, C in order.
    function TryDesk({id,close,source,head=null,ready:published,seed}){
      const [base,follow]=useState(head?.label??head),seeded=useRef(false),here=useRef(true),root=useRef(),files=useRef(),swapping=useRef(null)
      const [data,set]=useState(null),[busy,wait]=useState('正在读取…'),[error,warn]=useState(''),[message,tell]=useState('')
      const [steps,remember]=useState([]),[name,rename]=useState(''),[shelf,open]=useState(false),[over,lift]=useState(false),[slow,lag]=useState(false)
      // now: the edit on screen, with the host's last revision. unsaved: it holds picks the host has not taken yet.
      const flight=useRef(false),writing=useRef(null),now=useRef(null),unsaved=useRef(false)
      const edit=data?.edit,assets=edit?.assets||[],have=assets.filter(Boolean),ready=!!assets[0]&&have.length>1
      // A saved look may name a clip that is not here: that part stays on A, as in the combined cut.
      const picks=edit?.picks.map(k=>assets[k]?k:0)
      function put(next){now.current=next;set(old=>({...old,edit:next}))}
      const load=()=>request('try',{film:id}).then(result=>{now.current=result.edit;unsaved.current=false;set(result)})
      useEffect(()=>{
        let live=here.current=true
        ;(async()=>{
          try{
            while(tryJobs.has(id))await tryJobs.get(id)
            const result=await request('try',{film:id})
            if(live){now.current=result.edit;set(result);warn(tryTold.get(id)||'');tryTold.delete(id)}
          }catch{if(live)warn('打不开，请关掉再试。')}
          finally{if(live)wait('')}
        })()
        return ()=>{live=here.current=false}
      },[id])
      useEffect(()=>{
        lag(false)
        const timer=busy&&setTimeout(()=>lag(true),12000)
        return ()=>clearTimeout(timer)
      },[busy])
      const say=text=>here.current?warn(text):tryTold.set(id,text)
      useLayoutEffect(()=>{root.current?.focus({preventScroll:true})},[])
      async function trouble(e){
        const code=e?.code
        // Only what the host found in the file is said about the file. Anything else is not its fault.
        if(e?.file)return say(tryFileError[code]?t('{f} 放不进来：').replace('{f}',e.file)+t(tryFileError[code]):
          code==='try_unavailable'?'这台电脑上还没有处理视频的工具。':t('{f} 没放进去，请再放一次。').replace('{f}',e.file))
        if(code==='stale'){await load().catch(()=>{});remember([]);return say('别的窗口刚改过这里，已经换成最新的。')}
        if(code==='newer'){
          const film=await request('film',{id}).catch(()=>null)
          if(film?.versions?.length){follow(film.versions.at(-1).label);return say('导演刚交了新的一版。你挑的都在，再按一次就排在它后面。')}
        }
        say(code==='try_unavailable'?'这台电脑上还没有处理视频的工具。':'没有成功，你挑的都在，再试一次。')
      }
      function act(label,fn){
        if(flight.current||!now.current)return
        flight.current=true;wait(label);warn('');tell('')
        tryJob(id,(async()=>{
          try{await writing.current;if(unsaved.current)await write();await fn()}catch(e){await trouble(e)}
          finally{flight.current=false;wait('')}
        })())
      }
      const call=(what,body)=>request('try.'+what,{film:id},{...body,expected:now.current.rev})
      // A pick shows at once and is written behind it, one after another; only the newest state is ever sent.
      async function write(){
        for(;;){
          const {cuts,picks}=now.current,next=await call('choose',{cuts,picks}),same=now.current.cuts===cuts&&now.current.picks===picks
          put(same?next:{...now.current,rev:next.rev})
          if(same){unsaved.current=false;return}
        }
      }
      function choose({cuts,picks},back=false){
        if(flight.current)return
        const was=now.current
        warn('');tell('')
        remember(old=>back?old.slice(0,-1):[...old.slice(-49),{cuts:was.cuts,picks:was.picks}])
        put({...was,cuts,picks,output:null});unsaved.current=true
        if(!writing.current)writing.current=tryJob(id,write().catch(trouble).finally(()=>{writing.current=null}))
      }
      // slot: the clip to replace. Without one they fill the empty places; fresh starts over with these clips alone.
      const bring=(list,{slot=null,fresh=false}={})=>act('正在放进视频…',async()=>{
        let next=now.current,wrong,first=fresh
        const room=slot!=null?1:fresh?3:next.assets.filter(a=>!a).length
        if(!room)return warn('已经有三段了。点左边的字母，换掉其中一段。')
        for(const file of list.slice(0,room)){
          try{
            if(file.size>TRY_BYTES)throw {code:'try_too_large'}
            const at=slot??(first?0:next.assets.findIndex(a=>!a))
            const res=await fetch(url('try.asset',{film:id,rev:next.rev,slot:at,...first?{fresh:'1'}:{}}),{method:'POST',headers:{'content-type':'application/octet-stream'},body:file})
            const body=await res.json()
            if(!res.ok||body.error)throw {code:body.error}
            next=body;first=false;tryHeld.set(file,id)
          }catch(e){if(e.code==='stale')throw e;wrong||={code:e.code,file:file.name}}
        }
        put(next);if(fresh)remember([])
        if(wrong)throw wrong
        if(list.length>room)tell('一次最多三段，多的没有放。')
      })
      useEffect(()=>{
        if(!edit||busy||seeded.current||!seed?.length)return
        seeded.current=true
        // The same files as last time are already in, with everything he picked from them.
        const more=seed.filter(file=>tryHeld.get(file)!==id)
        if(more.length)bring(more,{fresh:more.length===seed.length||more.length>assets.filter(a=>!a).length})
      },[!!edit,busy])
      const finished=async()=>{
        if(!now.current.output){wait('正在拼成一条…');put(await call('render'))}
        return now.current
      }
      const publish=()=>act('正在放进片子…',async()=>{
        await finished();wait('正在放进片子…')
        const {label}=await call('publish',{head:base})
        if(here.current)published(label)
      })
      const file=()=>url('try.video',{film:id,asset:now.current.output.id,download:'1'})
      const download=()=>act('正在拼成一条…',async()=>{
        await finished()
        const a=document.createElement('a');a.href=file();a.download='';a.click()
      })
      const save=title=>act('正在保存…',async()=>{
        const look=await call('look',{title})
        set(old=>({...old,looks:[look,...old.looks]}));rename('');tell('已保存拍法')
      })
      const demo=()=>act('正在载入三版…',async()=>put(await call('demo')))
      const urls=[0,1,2].map(i=>assets[i]?url('try.video',{film:id,asset:assets[i].id}):null)
      // He may leave at any time: what is under way goes on (tryJobs), and is there when he is back.
      function back(){if(shelf)open(false);else close()}
      function keys(e){
        e.stopPropagation()
        if(e.key==='Escape'&&!e.isComposing&&!e.nativeEvent?.isComposing&&e.keyCode!==229)back()
        if(e.key!=='Tab')return
        const box=e.currentTarget,items=[...box.querySelectorAll('input,button,a[href]')].filter(x=>!x.disabled&&x.getClientRects().length)
        if(e.target===box||e.target===(e.shiftKey?items[0]:items.at(-1))){e.preventDefault();(e.shiftKey?items.at(-1):items[0])?.focus()}
      }
      // Only what changes what he will see or hear, and only when it does.
      const note=ready&&(!assets[0].audio&&have.some(a=>a.audio)?'声音用 A 的，A 没有声音。':
        have.some(a=>Math.abs(a.duration/assets[0].duration-1)>.05)?'长短不一样，都按 A 的长度放快或放慢。':'')
      const like=source&&ready&&(source.cuts.join()!==edit.cuts.join()||source.picks.join()!==edit.picks.join())
      const looks=data&&(data.looksUnavailable||ready||data.looks.length>0)
      return h('section',{className:'cb-series cb-local cb-try'+(over?' over':''),ref:root,role:'dialog','aria-label':t('挑着拼成一条'),'aria-busy':!!busy,
        onKeyDown:keys,onPointerDown:e=>{e.stopPropagation();if(shelf&&!e.target.closest('.cb-try-shelf,.cb-try-shelf-open'))open(false)},tabIndex:-1,
        ...fileDrop(list=>{if(list.length)bring(list,{fresh:!have.length})},lift)},
        div('cb-line'+(source?' cb-try-from':''),source&&tool('back','返回',back),h('strong',null,t('挑着拼成一条')),span('cb-grow'),
          steps.length>0&&tool('undo','撤销',()=>choose(steps.at(-1),true),{disabled:!!busy}),
          like&&btn(t('按参考分段'),()=>choose(source),'cb-try-quiet',{disabled:!!busy}),
          looks&&btn(t('用过的拍法'),()=>open(!shelf),'cb-try-quiet cb-try-shelf-open'+(shelf?' cb-on':''),{'aria-expanded':shelf}),
          !source&&tool('close','关闭',back)),
        shelf&&div('cb-try-shelf',data.looksUnavailable?span('cb-local-warning',t('暂时读不到拍法库，仍可选片和下载。')):
          h(TryLooks,{name,rename,looks:data.looks,apply:look=>{open(false);choose(look)},save:ready&&save,busy:!!busy})),
        h('input',{ref:files,hidden:true,type:'file',accept:TRY_FILES,'aria-label':t('选视频'),
          onChange:e=>{const list=[...e.target.files];e.target.value='';if(list.length)bring(list,{slot:swapping.current})}}),
        div('cb-try-room',edit&&(ready?h(TryScreen,{urls,durations:assets.map(a=>a?.duration),cuts:edit.cuts,picks,change:choose,busy:!!busy,
            swap:i=>{swapping.current=i;files.current.click()}}):
          busy?null:h(TryStart,{urls:urls.filter(Boolean),add:list=>{if(list.length)bring(list)},busy:!!busy,demo:data.demo&&!have.length?demo:null}))),
        div('cb-local-bottom',div('cb-try-told',error?h('span',{role:'alert',className:'cb-local-warning'},t(error)):
          h('span',{role:'status',className:'cb-local-hint'},t(busy||message||note||'')+(busy&&slow?' '+t('比平时慢，可以先去做别的，这里会接着做。'):'')),
          published&&h(StartSaid,{film:id})),
          ready&&(edit.output?h('a',{className:'cb-try-quiet',href:file(),download:''},t('下载合片')):btn(t('下载合片'),download,'cb-try-quiet',{disabled:!!busy})),
          ready&&published&&btn(t(base?'用作新一版':'用作这部片'),publish,'cb-primary',{disabled:!!busy})))
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-try>.cb-line>strong{font-size:16px;font-weight:600;padding-left:12px}
 .cb-try>.cb-try-from>strong{padding-left:0}
 .cb-try.over{box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-try-room{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;container:try-room / size}
 .cb-try .cb-local-bottom{max-width:none;min-height:60px;flex-wrap:nowrap}
 .cb-try .cb-local-bottom>:is(a,button){flex:none}
 .cb-try-told{flex:1;min-width:0}
 .cb-try-told>span{display:block}
 .cb-try-told>.cb-start-said{padding:0}
 .cb-try a.cb-try-quiet{text-decoration:none;color:var(--sub)}
 .cb-try-shelf{position:absolute;right:12px;top:60px;z-index:3;width:min(360px,calc(100% - 24px));max-height:60%;overflow:auto;padding:12px;border-radius:12px;background:var(--raise);box-shadow:var(--shadow);animation:cb-pop 200ms var(--curve)}
}
`)
    // A choice always belongs to a specific plan and study revision. Never read OCR,
    // captions or the director's free-form labels into the outgoing instruction.
    const studyAspects=['节奏','构图','光色']
    const studyTime=s=>s.toFixed(2)+'s'
    const studySpan=(study,plan,i)=>studyTime(plan.beats[i].start)+' – '+studyTime(plan.beats[i+1]?.start??study.duration)
    function studyChoices(study,mode,picks){
      const plan=study?.[mode]
      if(!plan||!['local','director'].includes(mode))return []
      return plan.beats.flatMap((beat,i)=>{
        const tags=studyAspects.filter(tag=>picks[i]?.includes(tag))
        if(!tags.length||!study.frames[beat.frame])return []
        return [{i,frame:beat.frame,span:studySpan(study,plan,i),tags}]
      })
    }
    function studyBrief(choices,pair,extra){
      const lines=choices.map(c=>`${c.span}（取样 #${c.frame}）学${c.tags.join('和')}`)
      if(pair)lines.push(`请对比 ${pair}，指出能从两帧看出的变化`)
      if(extra.trim())lines.push(extra.trim())
      if(choices.length)lines.push('逐段对照我指定的取样，说清依据和换成自己素材的拍法。其余段只作上下文。取样不足的地方请标出来。')
      return lines.join('。 ')
    }
    function flipAspect(picks,i,tag){
      const current=picks[i]||[]
      return {...picks,[i]:current.includes(tag)?current.filter(x=>x!==tag):[...current,tag]}
    }
    // A private study belongs to the film, not to the selected conversation or to a product image.
    const studyError={
      HOLD_CONFIRM:'请确认只读取这一条公开视频。',HOLD_LINK:'请粘贴一条小红书或抖音的公开视频链接。',
      HOLD_CREDENTIALS:'暂时不能保存密钥。请检查本机凭证服务，或改用本地视频。',HOLD_KEY:'请填写有效的 TikHub API Key。',
      HOLD_AUTH:'TikHub 拒绝授权，请检查密钥和权限。',HOLD_QUOTA:'TikHub 额度不足。',HOLD_RATE:'TikHub 请求过于频繁，请稍后再试。',
      HOLD_NETWORK:'改片机连不上 TikHub。',HOLD_SERVICE:'TikHub 服务出错，请稍后再试。',HOLD_PARAMETER:'TikHub 不接受这个链接，请换一条。',
      HOLD_PROXY:'代理地址被拦截，未向 TikHub 发送请求。',HOLD_ADDRESS:'网络地址不可用，未向 TikHub 发送请求。',
      HOLD_TIKHUB:'没能读到 TikHub 的视频信息。',HOLD_PRIVATE:'这条内容限制读取，请换一条有权使用的公开视频。',
      HOLD_NO_VIDEO:'没读到视频。请确认是公开视频，不是图集。',HOLD_MEDIA:'没拿到可直接读取的视频，请改用本地文件。',
      HOLD_TOO_LARGE:'视频超过 32 MB，请截取关键片段。',HOLD_TIMEOUT:'读取超时，没有重试。可以改用本地视频。',
      ref_invalid:'没能解码这段视频，请用 MP4 或 MOV。',ref_too_large:'视频超过 32 MB，请截取关键片段。',
      ref_duration:'请截取 2 秒到 3 分钟的片段。',ref_busy:'另一段参考正在读取，稍后再试。',ref_unavailable:'请检查改片机上的 FFmpeg 和 ffprobe。',
      ref_timeout:'处理超时，请截取较短片段。',stale:'参考已更新，请关掉再打开。',composer:'导演还没连上，请稍后再试。',
    }
    const deskWords={
      '读链接要用 TikHub 的密钥。没有的话，把视频存下来再选它也行。':'Reading a link needs a TikHub key. Or save the video and choose the file.',
      '请确认只读取这一条公开视频。':'Confirm that only this one public video is read.','请粘贴一条小红书或抖音的公开视频链接。':'Paste one link to a public Xiaohongshu or Douyin video.',
      '暂时不能保存密钥。请检查本机凭证服务，或改用本地视频。':'The key cannot be saved right now. Check the credential service on this computer, or use a local video.','请填写有效的 TikHub API Key。':'Enter a valid TikHub API key.',
      'TikHub 拒绝授权，请检查密钥和权限。':'TikHub refused the key. Check the key and its permissions.','TikHub 额度不足。':'Your TikHub balance is too low.','TikHub 请求过于频繁，请稍后再试。':'Too many TikHub requests. Try again later.',
      '改片机连不上 TikHub。':'This computer cannot reach TikHub.','TikHub 服务出错，请稍后再试。':'TikHub had an error. Try again later.','TikHub 不接受这个链接，请换一条。':'TikHub does not accept this link. Try another one.',
      '代理地址被拦截，未向 TikHub 发送请求。':'The proxy address was blocked. Nothing was sent to TikHub.','网络地址不可用，未向 TikHub 发送请求。':'The network address cannot be used. Nothing was sent to TikHub.',
      '没能读到 TikHub 的视频信息。':'Could not read the video details from TikHub.','这条内容限制读取，请换一条有权使用的公开视频。':'This post is restricted. Use a public video you have the rights to.',
      '没读到视频。请确认是公开视频，不是图集。':'No video found. Make sure it is a public video, not a set of pictures.','没拿到可直接读取的视频，请改用本地文件。':'No video that can be read directly. Use a local file.',
      '视频超过 32 MB，请截取关键片段。':'The video is over 32 MB. Trim it to the part that matters.','读取超时，没有重试。可以改用本地视频。':'Reading timed out and was not tried again. You can use a local video.',
      '没能解码这段视频，请用 MP4 或 MOV。':'This video cannot be decoded. Use MP4 or MOV.','请截取 2 秒到 3 分钟的片段。':'Trim the clip to between 2 seconds and 3 minutes.',
      '另一段参考正在读取，稍后再试。':'Another reference is being read. Try again shortly.','请检查改片机上的 FFmpeg 和 ffprobe。':'Check FFmpeg and ffprobe on this computer.',
      '处理超时，请截取较短片段。':'This took too long. Trim a shorter clip.','参考已更新，请关掉再打开。':'The reference has changed. Close this and open it again.',
      '请关掉再打开。':'Close this and open it again.','没有完成，请检查原片或重新打开。':'That did not finish. Check the original video or open this again.',
      '拆这条参考 · 只分析':'Study this reference · analysis only','MP4 / MOV · 2–180 秒 · ≤32 MB':'MP4 / MOV · 2–180 s · ≤32 MB',
      '本机初判':'First look, on this computer','导演判断':'The director’s reading','看本机初判':'See the first look','看导演判断':'See the director’s reading',
      '文字可能识错':'text may be misread','未识别字幕':'captions not read','未分析声音':'sound not analysed','无音轨':'no sound track','不是流量归因':'not a reason for its views','正在读取…':'Reading…'
    }
    Object.assign(en,deskWords)
    Object.assign(zh,Object.fromEntries(Object.keys(deskWords).map(k=>[k,k])))
    // Which study a clip or a link from the start box became: pressing the button again shows it instead of reading (and
    // paying for) the same thing twice. A link is remembered across a reload, a file cannot be.
    const studiedFile=new WeakMap()
    const studiedAs=(id,seed)=>seed?.file?studiedFile.get(seed.file):seed?.link&&formKept(id,'link')?.link===seed.link?formKept(id,'link').rev:undefined
    function ReferenceDesk({id,sid,version,nth,latest,close,ready,connect,seed:from}){
      // from: set whenever the start box opened this (34-start.js). seed: he came with a clip or a link in it. said: his
      // sentence there; it starts off this page's own box. carried: it did, so it goes when that box goes to the director.
      const seed=from?.file||from?.link?from:null,said=from?.text||'',carried=useRef(false)
      const [data,set]=useState(),[stage,go]=useState('loading'),[mode,pick]=useState('local')
      const [link,paste]=useState(seed?.link||''),[file,choose]=useState(seed?.file),[error,warn]=useState(''),[busy,wait]=useState(false)
      const [brief,describe]=useState(''),[zoom,look]=useState(null),[keys,config]=useState(false),[confirm,clear]=useState(false)
      const [pin,fix]=useState(null),[focusPair,focus]=useState('')
      const [selections,saveSelections]=useState({}),[library,shelf]=useState([])
      // arrived: he came with something in his hands and it has not been read yet, so the way back is the start box.
      const arrived=useRef(!!seed)
      const video=useRef(),secret=useRef(),root=useRef(),flight=useRef(false)
      const study=data?.study,plan=study?.[mode],hub=data?.hub,rev=study?.rev||''
      const picks=selections[mode]||{}
      function select(update){saveSelections(old=>({...old,[mode]:typeof update==='function'?update(old[mode]||{}):update}))}
      const choices=studyChoices(study,mode,picks),words=studyBrief(choices,focusPair,brief)
      const canMake=(!version||!!version.series)&&plan&&!plan.weak
      const canVoice=plan?.beats?.length>=2&&plan.beats.length<=8
      // What he picked and wrote about this study, on any of its two readings. Not while another video is being chosen.
      const begunWords=Object.values(selections).some(one=>Object.values(one||{}).some(tags=>tags?.length))||!!focusPair||brief.trim()!==(carried.current?said:'')
      useEffect(()=>{
        if(rev&&['report','brief'].includes(stage))formKeep(id,'study',begunWords?{rev,mode,selections,brief,focusPair,said:carried.current?said:''}:null)
      },[rev,stage,mode,selections,brief,focusPair])
      function view(next){go(next);warn('');config(false);clear(false);look(null);fix(null)}
      useEffect(()=>{
        let live=true
        request('reference',{film:id}).then(result=>{
          if(!live)return
          set(result)
          const same=!!seed&&!!result.study&&studiedAs(id,seed)===result.study.rev,saved=formKept(id,'study')
          if(same){arrived.current=false;choose(null);paste('')}
          if(saved?.rev===result.study?.rev&&result.study?.[saved?.mode]&&(!seed||same)){
            carried.current=(saved.said||'')===said
            pick(saved.mode);saveSelections(saved.selections||{});focus(saved.focusPair||'');describe(saved.brief||'');view('brief')
          }else{
            if(!seed||same){describe(said);carried.current=true}
            pick(result.study?.director?'director':'local');view(result.study&&(!seed||same)?'report':'source')
            if(!result.study)request('reference.recent',{film:id}).then(r=>{if(live)shelf(r.items)},()=>{})
          }
        },()=>{if(live){go('source');warn('请关掉再打开。')}})
        return ()=>{live=false}
      },[id])
      useLayoutEffect(()=>{
        const box=root.current
        if(!box)return
        const target=keys?secret.current:box.querySelector('input[type=text]')
        ;(target||box).focus({preventScroll:true})
      },[stage,keys,zoom])
      async function act(fn){
        if(flight.current)return
        flight.current=true;wait(true);warn('')
        try{await fn()}catch(e){warn(studyError[e.code]||'没有完成，请检查原片或重新打开。')}
        finally{flight.current=false;wait(false)}
      }
      const saveKey=remove=>act(async()=>{
        const key=remove?'':secret.current.value.trim()
        if(!remove&&!key)throw {code:'HOLD_KEY'}
        const hub=await post('reference.key',{key})
        set({...data,hub});clear(false);config(false)
      })
      const analyze=()=>act(async()=>{
        const params={film:id,rev}
        let result
        if(file){
          if(file.size>32*1024*1024)throw {code:'ref_too_large'}
          const res=await fetch(url('reference.read',params),{method:'POST',headers:{'content-type':'application/octet-stream'},body:file})
          if(res.status===413)throw {code:'ref_too_large'}
          result=await res.json()
          if(!res.ok||result.error)throw {code:result.error}
        }else result=await request('reference.read',params,{link:link.trim(),confirm:true})
        adopted(result)
      })
      // A clip dropped into the start box is read at once (on this machine, free). A link waits for his press, it costs a
      // call; so does a clip that would replace what was read before.
      const begun=useRef(false)
      useEffect(()=>{if(data&&seed?.file&&!begun.current){begun.current=true;if(!data.study)analyze()}},[!!data])
      function adopted(result){
        if(file&&result.study)studiedFile.set(file,result.study.rev)
        else if(link.trim()&&result.study)formKeep(id,'link',{link:link.trim(),rev:result.study.rev})
        // Another video on the same visit: the sentence has had its turn in this box, unless it is still standing in it.
        const asked=arrived.current||brief===said?said:''
        carried.current=!said||!!asked;arrived.current=false
        set({...data,...result});pick('local');paste('');choose(null);describe(asked);focus('');saveSelections({});shelf([]);view('report')
      }
      function reuse(item){
        return act(async()=>adopted(await request('reference.reuse',{film:id},{film:item.film,rev:item.rev})))
      }
      function draft(){
        try{
          if(!words||!sid)throw Error()
          const label=choices.length?t('借拍法 · {n} 段').replace('{n}',choices.length):t('拆这条参考 · 只分析')
          insertChip(sid,{kind:'study',id:study.id,studyRev:rev,film:id,words},label)
          formKeep(id,'study',null)
          if(from&&carried.current)startDone(id)
          close()
          connect?.()
        }catch{warn(studyError.composer)}
      }
      function back(){
        if(busy)return
        if(zoom!==null){look(null);fix(null)}
        else if(keys){config(false);clear(false);warn('')}
        else if(stage==='brief'||stage==='source'&&study&&!arrived.current)view('report')
        else close()
      }
      if(stage==='make')return h(SeriesStudio,{id,version,nth,latest,close:()=>view('report'),ready,reference:{rev,plan,mode,frames:study.frames,duration:study.duration}})
      if(stage==='voice')return h(VoiceStudio,{id,version,nth,latest,close:()=>view('report'),ready,reference:{rev,plan,mode,frames:study.frames}})
      if(stage==='try')return h(TryDesk,{key:id,id,head:latest||null,ready,source:tryFromStudy(study,plan,picks),close:()=>view(study?'brief':'source')})
      const main=(s,fn,disabled)=>btn(t(s),fn,'cb-primary cb-local-make',{disabled:busy||!!disabled})
      const small=(s,fn,disabled=false)=>btn(t(s),fn,'cb-ref-action',{disabled:busy||disabled})
      const note=(s)=>span('cb-local-hint',t(s))
      const controls=(...items)=>div('cb-local-bottom',error&&h('span',{className:'cb-local-warning',role:'alert'},t(error)),...items)
      const seconds=n=>n.toFixed(2)+'s'
      function preview(frame,i){return btn(h('img',{src:frame.image,alt:seconds(frame.at)}),()=>look(i),'cb-ref-shot',{key:i,'aria-label':t('放大')+' '+seconds(frame.at)})}
      function source(){
        const configured=hub?.configured,hasLink=!!link.trim(),selected=hasLink||!!file
        const badKey=error===studyError.HOLD_AUTH||error===studyError.HOLD_KEY
        const blocked=hasLink&&(error===studyError.HOLD_PROXY||error===studyError.HOLD_ADDRESS)
        const needKey=hasLink&&(!configured||badKey)
        if(keys)return group(
          h('input',{key:'key',ref:secret,type:'password','aria-label':'TikHub API Key',autoComplete:'new-password',spellCheck:false,disabled:busy,placeholder:t(configured?'已保存，输入可更换':'输入密钥')}),
          note('此入口共用密钥和额度。'),
          controls(configured&&small(confirm?'确认移除':'移除密钥',()=>confirm?saveKey(true):clear(true)),span('cb-grow'),main(busy?'保存中…':'保存密钥',()=>saveKey(false))))
        return group(
          div('cb-ref-link',h('input',{type:'text','aria-label':t('粘贴抖音或小红书链接'),placeholder:t('粘贴抖音或小红书链接'),value:link,disabled:busy,autoComplete:'off',spellCheck:false,onChange:e=>{paste(e.target.value);choose(null);warn('')}}),
            link&&tool('close','清空链接',()=>{paste('');warn('');root.current.querySelector('input[type=text]')?.focus()},{disabled:busy})),
          h('input',{type:'file',ref:video,hidden:true,accept:'video/mp4,video/quicktime,.mov,.mp4,.m4v',disabled:busy,onChange:e=>{
            const f=e.target.files[0];e.target.value='';if(f)bring(f)
          }}),
          error&&h('div',{className:'cb-local-warning',role:'alert'},t(error)),
          div('cb-ref-file',btn(group(icon('filmFile'),t(file?'换视频':hasLink&&error?'改用本地视频':'选择本地视频')),()=>video.current.click(),'cb-ref-action',{disabled:busy}),
            file?cut(file.name):!hasLink&&note('MP4 / MOV · 2–180 秒 · ≤32 MB')),
          blocked&&small('修复网络后重新准备',()=>warn('')),
          needKey&&!badKey&&!blocked&&div('cb-ref-notes',note('读链接要用 TikHub 的密钥。没有的话，把视频存下来再选它也行。')),
          selected&&!needKey&&!blocked&&div('cb-ref-notes',
            hasLink&&note('TikHub 可能扣费，失败也可能计费。'),hasLink&&note('仅限授权素材。片库只存取样和分析。'),
            study&&span('cb-local-warning',t('新分析会替换上一次。'))),
          selected&&!blocked&&div('cb-ref-submit',main(busy?'分析中…':needKey?(badKey?'检查密钥':'设置密钥'):file?'本机分析 · 免费':'读取一次',needKey?settings:analyze,!data||file?.size>32*1024*1024)),
          // A film with a cut or a story board has no start box, so its way to combining takes is here.
          !from&&!study&&!selected&&div('cb-ref-file',btn(t('从几版里挑着拼'),()=>view('try'),'cb-ref-action',{disabled:busy})),
          !study&&!selected&&library.length>0&&div('cb-ref-recent',h('b',null,t('用过的参考')),
            library.map(item=>btn(group(h('img',{src:item.image,alt:''}),div('cb-ref-entry',cut(item.title),span('cb-clock',seconds(item.duration)+' · '+t('{n} 段').replace('{n}',item.beats))),icon('next')),
              ()=>reuse(item),'cb-ref-replay',{key:item.film,disabled:busy,'aria-label':t('借用参考')+' · '+item.title}))))
      }
      function bring(f){
        if(busy||keys||stage!=='source')return
        if(startType(f)!=='clip'&&!/\.m4v$/i.test(f.name))return warn(studyError.ref_invalid)
        choose(f);paste('');warn(f.size>32*1024*1024?studyError.ref_too_large:'')
      }
      function settings(){config(true);clear(false);warn('')}
      function compare(){
        const [first,second]=plan.beats
        const pair=study.local?.contrast||(!plan.weak&&second?{before:first.frame,after:second.frame}:null)
        if(!pair||!study.frames[pair.before]||!study.frames[pair.after])return null
        const shot=i=>h('span',null,h('img',{src:study.frames[i].image,alt:''}),h('time',null,seconds(study.frames[i].at)))
        return group(btn(group(shot(pair.before),shot(pair.after)),()=>{fix(pair.before);look(pair.after)},'cb-ref-pair',{'aria-label':t('两帧对照')}),
          pair.caption&&div('cb-ref-observed',pair.caption))
      }
      function inspectFrames(){
        const left=study.frames[pin],right=study.frames[zoom]
        const display=f=>div('cb-ref-large',h('img',{src:f.image,alt:seconds(f.at)}),span('cb-clock',seconds(f.at)))
        return group(div('cb-ref-inspect',left&&display(left),display(right)),
          right.text&&div('cb-ref-observed',right.text.slice(0,100)),
          controls(small('上一帧',()=>look(zoom-1),!zoom),small('下一帧',()=>look(zoom+1),zoom===study.frames.length-1),span('cb-grow'),
            small(left?'取消固定':'固定左帧',()=>{fix(left?null:zoom);if(!left)look(zoom===study.frames.length-1?zoom-1:zoom+1)}),
            left&&zoom!==pin&&main('用这两帧提问',()=>{focus(`${seconds(left.at)} ↔ ${seconds(right.at)}`);view('brief')})))
      }
      function report(){
        return group(div('cb-local-scroll',div('cb-local-form cb-ref-form',
          div('cb-line',note(t(mode==='director'?'导演判断':'本机初判')+' · '+seconds(study.duration)),
            study.director&&small(mode==='local'?'看导演判断':'看本机初判',()=>pick(mode==='local'?'director':'local'))),
          h('strong',{className:'cb-ref-thesis'},plan.thesis),
          compare(),
          h('details',null,h('summary',null,t('分析依据')),div('cb-ref-test',plan.test),
            plan.style?.length>0&&div('cb-ref-observed',plan.style.join(' ')),
            div('cb-ref-meta',note([study.ocr?'文字可能识错':'未识别字幕',study.platform==='samples'?'未带原声':study.audio?'未分析声音':'无音轨','不是流量归因'].map(s=>t(s)).join(' · ')))),
          plan.beats.map((b,i)=>h('section',{className:'cb-ref-beat',key:i},
            preview(study.frames[b.frame],b.frame),div('cb-ref-copy',
              div('cb-line',h('b',null,b.role),span('cb-clock',seconds(b.start)+' – '+seconds(plan.beats[i+1]?.start??study.duration))),
              div('cb-ref-observed',b.evidence),h('details',null,h('summary',null,t('拍法')),div('',b.why),div('cb-ref-change',b.adapt),
              b.heading&&div('cb-ref-observed',b.heading+' · '+b.detail))))),
          h('details',null,h('summary',null,t('全部取样')+' · '+study.frames.length),study.caption&&div('cb-ref-observed',study.caption),
            div('cb-ref-all',study.frames.map(preview))))),
          controls(canMake&&small('无声试拍',()=>view('make')),canVoice&&small('跟口播拍',()=>view('voice')),
            span('cb-grow'),main('挑拍法',()=>view('brief'))))
      }
      function briefing(){
        const ask=()=>{close();connect?.()}
        return group(div('cb-local-scroll',div('cb-local-form cb-ref-form cb-borrow',
          focusPair&&div('cb-line cb-ref-observed',focusPair,tool('close','取消对照',()=>focus(''))),
          div('cb-borrow-grid',plan.beats.map((b,i)=>{
            const stamp=studySpan(study,plan,i),chosen=!!picks[i]?.length,f=study.frames[b.frame]
            return h('section',{key:i,className:'cb-borrow-shot'+(chosen?' picked':''),'aria-label':stamp},
              btn(group(h('img',{src:f.image,alt:''}),h('time',null,String(i+1).padStart(2,'0')+'  ·  '+stamp),chosen&&span('cb-borrow-check',icon('check'))),()=>look(b.frame),'cb-borrow-still',{'aria-label':t('放大')+' '+seconds(f.at)}),
              div('cb-borrow-picks',studyAspects.map(tag=>btn(t(tag),()=>select(prev=>flipAspect(prev,i,tag)),'cb-borrow-tag',
                {key:tag,'aria-pressed':!!picks[i]?.includes(tag),'aria-label':stamp+' '+t(tag)}))))
          })),
          h('textarea',{value:brief,maxLength:560,rows:2,'aria-label':t('交给导演'),placeholder:t('还想补充什么？选填'),onChange:e=>describe(e.target.value)}))),
          div('cb-local-form cb-borrow-info',h('div',{role:'status'},choices.length?choices.map(c=>t('第 {n} 段').replace('{n}',c.i+1)+' · '+c.tags.map(tag=>t(tag)).join(' / ')).join('　'):focusPair?t('对比这两帧的构图、光色和节奏'):t('点选你想借的拍法，也可以直接写。')),
            note(sid?'发送后，模型会收到取样和文字，可能计费。':'选好导演后，回到「拆参考」继续。')),
          controls(small('清空选择',()=>{select({});focus('')},!choices.length&&!focusPair),small('从几版里挑着拼',()=>view('try')),span('cb-grow'),sid?main('加入待发',draft,!words):main('找导演',ask,!connect)))
      }
      const pic=study?.frames[zoom]
      const compact=!pic&&stage!=='report'&&stage!=='brief',prev=!!(pic||stage==='brief'||stage==='source'&&study&&!arrived.current||keys)
      const title=keys?'TikHub API Key':stage==='brief'?'想借哪一段的拍法？':'拆参考'
      return h('section',{className:'cb-series cb-local cb-reference'+(compact?' cb-ref-compact':''),ref:root,role:'dialog','aria-label':t(title),'data-cb-guard':busy?'busy':choices.length||focusPair||brief.trim()!==(carried.current?said:'')?'dirty':undefined,tabIndex:-1,...fileDrop(files=>bring(files[0])),onPointerDown:e=>e.stopPropagation(),onKeyDown:e=>{
        e.stopPropagation();if(e.key==='Escape'&&!e.isComposing)back()
        if(e.key==='Tab'){
          const focusable=[...e.currentTarget.querySelectorAll('input:not([hidden]),textarea,button,summary')].filter(x=>!x.disabled&&x.getClientRects().length)
          const first=focusable[0],last=focusable.at(-1)
          if(!first||e.target===e.currentTarget||e.target===(e.shiftKey?first:last)){e.preventDefault();(e.shiftKey?last:first)?.focus()}
        }
      }},div(compact?'cb-ref-window cb-ref-form':'cb-ref-full',div('cb-line',prev&&tool('back','返回',back,{disabled:busy}),h('strong',null,t(pic&&pin!==null?'两帧对照':title)),span('cb-grow'),
          stage==='report'&&!pic&&small('换参考',()=>view('source')),
          stage==='source'&&!keys&&tool('settings','链接设置',settings,{disabled:busy||!data}),
          !prev&&tool('close','关闭',back,{disabled:busy})),
        pic?inspectFrames():
          stage==='loading'?note('正在读取…'):stage==='source'?source():stage==='brief'?briefing():report()))
    }
    STYLES.push(`
 .cb-ref-window>.cb-line strong{text-align:left}
 .cb-ref-window>.cb-line strong:first-child{padding-left:12px}
`)
    const studioWords={
      '第 {n} 镜':'Shot {n}','更多选项':'More options','说明里的这几个字会突出显示，画面跟着动一下。':'These words stand out in the caption and the picture moves with them.',
      '少了一个做片用的部件（Popost）。到 DSH 的「插件」里卸载 Clapperboard，再装一次就会补上。卸载不会删片子。':'A part used to make films (Popost) is missing. Under Plugins in DSH, uninstall Clapperboard and install it again to get it. Uninstalling does not delete your films.',
      '这台电脑上没有找到 Node.js。到 nodejs.org 装好后重开 DSH。':'Node.js was not found on this computer. Install it from nodejs.org, then reopen DSH.',
      '图片总大小超限，请换小图。':'The pictures are too large together. Use smaller ones.','照这个拍法做小样':'Try a sample shot this way','为这镜另选图':'Use another picture for this shot','用主图':'Use the main picture'
    }
    Object.assign(en,studioWords)
    Object.assign(zh,Object.fromEntries(Object.keys(studioWords).map(k=>[k,k])))
    // Keep the file on the device until the owner asks for an export. Resampling strips camera metadata.
    async function seriesPhoto(file){
      if(!file||file.size>24*1024*1024||!['image/jpeg','image/png'].includes(file.type))throw Error()
      const bitmap=await createImageBitmap(file)
      try{
        const c=document.createElement('canvas'),scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height))
        c.width=Math.max(1,Math.round(scale*bitmap.width));c.height=Math.max(1,Math.round(scale*bitmap.height))
        c.getContext('2d').drawImage(bitmap,0,0,c.width,c.height)
        const data=c.toDataURL(file.type,.94)
        if(!data.startsWith('data:image/')||data.length>8*1024*1024)throw Error()
        return data
      }finally{bitmap.close()}
    }
    function seriesCueIssue({detail,cue=''}){
      if(!cue)return ''
      const text=detail.trim(),at=text.indexOf(cue)
      if(cue!==cue.trim()||at<0)return '节拍词要和说明中的原文一致'
      return at===text.lastIndexOf(cue)?'':'节拍词出现多次，请多选几个字'
    }
    // A word or two beside the picture is what the thing is called; a sentence is not, and must not end up in the film.
    const studioFits=(s,n)=>!!s.trim()&&[...s].reduce((w,c)=>w+(c.charCodeAt(0)<128?.58:1),0)<=n
    const studioName=s=>s&&studioFits(s,8)&&!/[\s，。！？、,.!?]/.test(s)?s:''
    // nth: the cut's name as he sees it everywhere else (第 2 版), from the viewer; its label (v02) is for the host.
    function SeriesStudio({id,version,nth,latest,index=0,close,ready,reference,seed}){
      const ref=useRef(),picker=useRef(),run=useRef(false),[head]=useState(latest||null)
      const [orig,setOrig]=useState(null),[image,setPhoto]=useState(''),[reading,setReading]=useState(false)
      const [busy,setBusy]=useState(false),[error,setError]=useState(''),[copy,write]=useState(null),[discard,ask]=useState(false)
      const [photos,setPhotos]=useState({}),initial=useRef(null),given=useRef('')
      const [trio,toggle]=useState(false),[openings,writeOpenings]=useState(()=>Array.from({length:2},()=>({heading:'',detail:'',cue:''})))
      const [picked,pick]=useState(null),[partial,keep]=useState(null),[unfolded,unfold]=useState(false)
      // anew: another product goes into this cut. It outlasts the picture, which is not kept: words written for the new
      // product must not land on the old one's pictures.
      const [anew,renew]=useState(false),[recalled,recall]=useState(false)
      const desk='studio:'+(reference?reference.rev+':'+reference.mode:version?.label||'new')
      const fresh=!version||!!image||!!reference||anew,fits=studioFits
      const blank=()=>({name:studioName(seed?.text),language:'zh',lines:Array.from({length:version?.series.pages.length||2},()=>({heading:'',detail:''}))})
      // What he had typed here before he went elsewhere, on top of what this form starts with.
      function putBack(start){
        const had=formKept(id,desk)
        if(!Array.isArray(had?.lines)||had.lines.length!==start.lines.length)return start
        const base=had.anew?blank():start
        if(had.anew)renew(true)
        if(Array.isArray(had.openings)&&had.openings.length===openings.length)writeOpenings(had.openings)
        if(had.files&&!seed?.photo)recall(true)
        // A name he has just put in the start box beats the one he typed here earlier.
        return {...base,...(typeof had.name==='string'?{name:studioName(seed?.text)||had.name}:{}),lines:base.lines.map((l,i)=>({...l,...had.lines[i]}))}
      }
      useLayoutEffect(()=>{ref.current?.focus({preventScroll:true})},[])
      useEffect(()=>{
        let live=true
        if(reference||!version){
          initial.current=reference?{name:reference.plan.name||'',language:'zh',lines:reference.plan.beats.map(b=>({heading:b.heading||'',detail:b.detail||'',...(b.cue?{cue:b.cue}:{})}))}:blank()
          write(putBack(initial.current))
          if(seed?.photo){
            setReading(true)
            seriesPhoto(seed.photo).then(data=>{if(live){given.current=data;setPhoto(data)}},()=>{if(live)setError('请选一张较小的 JPG 或 PNG。')}).finally(()=>{if(live)setReading(false)})
          }
        }
        else request('series',{film:id,version:version.label,item:'copy'}).then(x=>{
          if(live){setOrig(x);write(putBack(x))}
        },()=>{if(live)setError('这版的工程没读出来，请关掉再打开。')})
        return ()=>{live=false}
      },[])
      useLayoutEffect(()=>{
        if(copy&&!fresh){const row=ref.current?.querySelector(`[data-line="${index}"]`);row?.querySelector('input:not(:disabled)')?.focus({preventScroll:true});row?.scrollIntoView({block:'nearest'})}
      },[orig])
      const edits=orig&&copy&&!fresh?copy.lines.flatMap((line,i)=>{
        const delta={id:'b'+(i+1)}
        for(const key of ['heading','detail','locked'])if(line[key]!==orig.lines[i][key])delta[key]=line[key]
        if((line.cue||'')!==(orig.lines[i].cue||''))delta.cue=line.cue||''
        return Object.keys(delta).length>1?[delta]:[]
      }):[]
      const extraDraft=openings.some(l=>l.heading||l.detail||l.cue)
      // The picture he came in with is still in the start box: leaving loses nothing, so nothing is asked.
      const dirty=anew||image!==given.current||!!edits.length||extraDraft||!!Object.keys(photos).length||!!(initial.current&&copy&&JSON.stringify(copy)!==JSON.stringify(initial.current))
      const words=c=>JSON.stringify([c?.name,c?.lines]),typed=!!copy&&(fresh?words(copy)!==words(version&&!reference?blank():initial.current):!!edits.length)
      // What a reload takes with it: any picture here, the one he came in with too (the start box keeps it only in this page).
      const files=!!image||!!Object.keys(photos).length
      useEffect(()=>{
        if(copy)formKeep(id,desk,typed||extraDraft?{name:fresh?copy.name:undefined,lines:copy.lines,openings:extraDraft?openings:undefined,anew:fresh&&!!version&&!reference,files:files||recalled}:null)
      },[copy,openings,files])
      const canMake=trio||!!image||!!edits.length
      const firstLocked=!!(copy?.lines[0].locked||!fresh&&orig?.lines[0].locked)
      const touch=()=>{ask(false);recall(false);setError('');pick(null)}
      const change=(i,patch)=>{touch();write({...copy,lines:copy.lines.map((l,j)=>i===j?{...l,...patch}:l)})}
      // The accent words and the three openings are for a second look; once open they stay open.
      const more=unfolded||trio||extraDraft||!!(orig||initial.current)?.lines.some(l=>l.cue),solo=!version&&!reference
      function leave(){if(partial)return ready(partial.label,'b1');if(!busy&&!reading){if(dirty&&!discard)ask(true);else if(discard)ask(false);else close()}}
      function choose(e){const f=e.target.files?.[0];e.target.value='';return take(f)}
      async function take(f){
        if(!f||lock)return
        setReading(true);touch()
        try{const data=await seriesPhoto(f);if(version&&!image&&!reference&&!anew){write(blank());renew(true)}setPhoto(data)}
        catch{setError('请选一张较小的 JPG 或 PNG。')}
        finally{setReading(false)}
      }
      async function chooseShot(e,i){
        const f=e.target.files?.[0];e.target.value='';if(!f)return
        setReading(true);touch()
        try{const data=await seriesPhoto(f);setPhotos({...photos,['b'+(i+1)]:data})}
        catch{setError('请选一张较小的 JPG 或 PNG。')}
        finally{setReading(false)}
      }
      function missing(){
        if(!copy)return ''
        if(fresh&&!image)return t('还缺商品图')
        if(fresh&&!copy.name.trim())return t('还缺商品名')
        if(fresh&&!fits(copy.name,15))return t('请缩短标出的文字')
        for(const [i,line] of copy.lines.entries()){
          if(!line.heading.trim()||!line.detail.trim())return t(!line.heading.trim()?'第 {n} 镜还缺标题':'第 {n} 镜还缺说明').replace('{n}',i+1)
          if(!fits(line.heading,15)||!fits(line.detail,24))return t('请缩短标出的文字')
          if(seriesCueIssue(line))return t('第 {n} 镜：请检查节拍词').replace('{n}',i+1)
        }
        if(trio){
          if(firstLocked)return t('请先解锁第 1 镜')
          const key=l=>JSON.stringify([l.heading.trim(),l.detail.trim()]),seen=new Set([key(copy.lines[0])])
          for(const [i,line] of openings.entries()){
            const n=i+2
            if(!line.heading.trim()||!line.detail.trim())return t('请补全开场 {n} 的标题和说明').replace('{n}',n)
            if(!fits(line.heading,15)||!fits(line.detail,24))return t('请缩短标出的文字')
            if(seriesCueIssue(line))return t('开场 {n}：请检查节拍词').replace('{n}',n)
            if(seen.has(key(line)))return t('开场 {n} 重复了，请换个说法').replace('{n}',n)
            seen.add(key(line))
          }
        }
        return ''
      }
      const todo=missing(),valid=copy&&!todo
      const lock=busy||reading||!!partial
      async function make(){
        if(!valid||lock||run.current||!canMake)return
        run.current=true;setBusy(true);touch()
        try{
          if(image.length+Object.values(photos).reduce((sum,s)=>sum+s.length,0)>16*1024*1024)throw {code:'photos_size'}
          const result=await post('series.make',{film:id,base:version?.label,head,
            ...(trio?{openings}:{}),
            ...(reference?{photos,reference:{rev:reference.rev,mode:reference.mode}}:{}),
            ...(fresh?{image,copy:{...copy,language:/[\u3400-\u9fff]/.test(JSON.stringify(copy))?'zh':'en'}}:{edits})})
          formKeep(id,desk,null)
          if(trio&&result.partial){keep(result);setBusy(false);return}
          ready(result.label,trio?'b1':edits[0]?.id||'b1')
        }catch(e){
          setError(({photos_size:'图片总大小超限，请换小图。',stale:'已有新版。请先回去看，原稿还在。',series_busy:'正在出片，等上一版做好再试。',series_photo:'请换一张不同的商品图。',bad_series:'请检查每行字数和锁定状态。',series_source:'这版的工程没读出来，请关掉再打开。',series_failed:'没有做完，请检查 Chrome、FFmpeg 和空间后重试。',
            series_engine:'少了一个做片用的部件（Popost）。到 DSH 的「插件」里卸载 Clapperboard，再装一次就会补上。卸载不会删片子。',series_node:'这台电脑上没有找到 Node.js。到 nodejs.org 装好后重开 DSH。'})[e.code]||'暂时没收到结果，先看版本列表再试。')
          run.current=false;setBusy(false)
        }
      }
      const title=reference?'照这个拍法做小样':version?'改视频和图文':'一张图做短片'
      const field=(label,value,n,update,off=false,props={})=>h('label',null,span('',t(label),value&&!fits(value,n)&&span('cb-local-warning',t('请缩短'))),
        h('input',{value,disabled:!!off||busy||reading,readOnly:!!partial,'aria-invalid':!!value&&!fits(value,n),onChange:e=>update(e.target.value),placeholder:t(n===24?'一句说明，约 24 字以内':'约 15 字以内'),...props}))
      function fields(l,key,update,off=false){
        const issue=seriesCueIssue(l),selected=!off&&!lock&&picked?.key===key&&picked.word
        function select({currentTarget:input}){
          const word=input.value.slice(input.selectionStart,input.selectionEnd).trim()
          pick(word?{key,word}:null)
        }
        return group(field('标题',l.heading,15,heading=>update({heading}),off),!more?field('说明',l.detail,24,detail=>update({detail}),off):
          h('div',{className:'cb-cue-pair',onBlur:e=>{if(!e.currentTarget.contains(e.relatedTarget))pick(null)}},
            field('说明',l.detail,24,detail=>update({detail}),off,{onSelect:select}),
            selected?btn(t('设为节拍词'),()=>update({cue:selected}),'cb-cue-set cb-ref-action',{onMouseDown:e=>e.preventDefault()}):
              h('label',null,t('节拍词'),h('input',{value:l.cue||'',disabled:!!off||busy||reading,readOnly:!!partial,'aria-invalid':!!issue,
                placeholder:t('选填 · 从说明中选词'),onFocus:()=>pick(null),onChange:e=>update({cue:e.target.value})}))),
          issue&&div('cb-local-warning',t(issue)))
      }
      function variants(){
        return group(btn(group(span('cb-switch'),t('试三个开场')),()=>{touch();toggle(!trio)},'cb-quiet cb-cue-toggle',{
          role:'switch','aria-checked':trio,disabled:lock||firstLocked}),
          trio&&group(div('cb-local-hint',t('开场 1 用上面的文案，后面的镜头不变。')),
            openings.map((l,i)=>h('section',{key:i,className:'cb-cue-extra'},h('strong',null,t('开场 {n}').replace('{n}',i+2)),
              fields(l,'extra'+i,patch=>{touch();writeOpenings(openings.map((old,j)=>i===j?{...old,...patch}:old))})))))
      }
      return h('section',{className:'cb-series cb-local',ref,role:'dialog','aria-label':t(title),'data-cb-guard':lock?'busy':dirty?'dirty':undefined,tabIndex:-1,...fileDrop(files=>take(files[0])),onPointerDown:e=>e.stopPropagation(),onKeyDown:e=>{
        e.stopPropagation();if(e.key==='Escape'&&!e.isComposing)leave()
        if(e.key==='Tab'){
          const inputs=[...e.currentTarget.querySelectorAll('input:not([hidden]),button')].filter(x=>!x.disabled&&x.getClientRects().length)
          if(e.target===e.currentTarget||e.target===(e.shiftKey?inputs[0]:inputs.at(-1))){e.preventDefault();(e.shiftKey?inputs.at(-1):inputs[0])?.focus()}
        }
      }},div('cb-line',reference&&tool('back','返回',leave,{disabled:busy||reading}),h('strong',null,t(title)),span('cb-grow'),version&&span('cb-clock',nth||version.label),
          !reference&&tool('close','关闭',leave,{disabled:busy||reading})),
        div('cb-local-scroll',copy&&div('cb-local-form'+(solo?' cb-studio-solo':''),
          solo?div('cb-studio-photo',
            h('input',{ref:picker,type:'file',accept:'image/jpeg,image/png',hidden:true,onChange:choose}),
            btn(image?h('img',{src:image,alt:copy.name}):group(icon('add'),t('选商品图')),()=>picker.current.click(),'cb-studio-well',{disabled:lock,'aria-label':t(image?'重新选图':'选商品图')}),
            image&&btn(t('重新选图'),()=>picker.current.click(),'cb-studio-again',{disabled:lock})):
          div('cb-local-photo',image&&h('img',{src:image,alt:copy.name}),
            h('input',{ref:picker,type:'file',accept:'image/jpeg,image/png',hidden:true,onChange:choose}),
            btn(t((!version||reference||anew)&&!image?'选商品图':image?'重新选图':'换商品'),()=>picker.current.click(),'cb-local-pick',{disabled:lock||!!edits.length||!fresh&&extraDraft}),
            (image||anew)&&version&&!reference?btn(t('用回原商品'),()=>{setPhoto('');renew(false);write(orig);toggle(false);touch()},'',{disabled:lock||extraDraft||copy.name!==''||copy.lines.some(l=>l.heading||l.detail||l.cue)}):null,
            !fresh&&!edits.length&&span('cb-local-hint',t('换图后重填文案'))),
          div('cb-studio-words',reference?.duration>120&&span('cb-local-hint',t('试拍将等比缩短至 120 秒。')),
          fresh&&field('商品名',copy.name,15,name=>{touch();write({...copy,name})}),
          copy.lines.map((l,i)=>h('section',{key:i,'data-line':i,className:'cb-local-line'},
            reference&&h('img',{className:'cb-ref-sample',src:reference.frames[reference.plan.beats[i].frame].image,alt:reference.plan.beats[i].role}),
            !fresh&&h('img',{src:url('series',{film:id,version:version.label,item:'b'+(i+1)}),alt:orig.lines[i].heading}),
            div('cb-local-fields',div('cb-line',h('strong',null,t('第 {n} 镜').replace('{n}',i+1)),span('cb-grow'),
              !fresh&&btn(t(orig.lines[i].locked?(l.locked?'解锁':'取消解锁'):l.locked?'已锁定':'锁定'),()=>change(i,{locked:!l.locked}),'cb-local-lock',{disabled:lock||!i&&trio,'aria-pressed':l.locked})),
              !fresh&&orig.lines[i].locked?span('cb-local-hint',t(l.locked?'已锁定，不会改动。':'先做解锁版，再改这页。')):null,
              reference&&div('cb-ref-guide',h('strong',null,reference.plan.beats[i].role+' · '+reference.plan.beats[i].start.toFixed(2)+'s'),div('',reference.plan.beats[i].adapt),
                i>0&&div('cb-line',photos['b'+(i+1)]&&h('img',{src:photos['b'+(i+1)],alt:''}),
                  btn(t('为这镜另选图'),e=>e.currentTarget.nextElementSibling.click(),'cb-ref-action',{disabled:lock}),
                  h('input',{hidden:true,type:'file',accept:'image/jpeg,image/png',disabled:lock,onChange:e=>chooseShot(e,i)}),
                  photos['b'+(i+1)]&&btn(t('用主图'),()=>{const next={...photos};delete next['b'+(i+1)];setPhotos(next)},'',{disabled:lock}))),
              fields(l,i,patch=>change(i,patch),l.locked||!fresh&&orig.lines[i].locked),
              i===0&&more&&group(div('cb-local-hint',t('说明里的这几个字会突出显示，画面跟着动一下。')),variants())))),
          !more&&btn(t('更多选项'),()=>unfold(true),'cb-studio-more',{disabled:lock})))),
        !version&&!reference&&seed?.text&&!studioName(seed.text)&&h(StartSaid,{film:id}),
        div('cb-local-bottom',partial?group(
          h('span',{role:'alert',className:'cb-local-hint'},t('已保留前 {n} 版。其余未完成，可先复制文案。').replace('{n}',partial.openingsMade)),
          btn(t('查看成片'),leave,'cb-primary cb-local-make')):discard?group(span('',t('放弃这次修改？')),btn(t('继续改'),()=>ask(false)),btn(t('放弃修改'),()=>{formKeep(id,desk,null);close()},'cb-local-warning')):group(
          h('span',{role:'status',className:error?'cb-local-warning':'cb-local-hint'},!error&&!lock&&recalled?t('上次写的字都在，图片和文件要重新选。'):!error&&!lock&&(dirty||trio||fresh)&&todo?todo:t(error||(reading?'正在读图…':busy?'正在做视频和图文，请稍候…':trio?'三版分别保存':extraDraft?'这次不做另两个开场':reference?'无声分镜和图文':version?'保留旧版':'5 秒无声短片 · 2 页图文'))),
          btn(t(busy?'正在制作…':trio?'做三版':version?'做成新版':'做第一版'),make,'cb-primary cb-local-make',{disabled:!!lock||!valid||!canMake}))))
    }
    STYLES.push(`
 .cb-cue-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(156px,32%);align-items:end;gap:12px}
 .cb-local .cb-cue-set{margin-bottom:8px;background:var(--raise);border-radius:8px}
 .cb-local .cb-cue-toggle{padding:0;gap:8px}
 .cb-cue-extra{padding-top:12px;margin-top:8px;border-top:1px solid var(--hair)}
 .cb-cue-extra strong{display:block;margin-bottom:8px}
 .cb-local-line:has(.cb-cue-extra)>img{align-self:flex-start;margin-top:12px}
 @container sheet (max-width:560px){.cb-cue-pair{grid-template-columns:minmax(0,1fr);gap:0}.cb-local .cb-cue-set{margin-top:23px}}
 .cb-local>.cb-line>strong:first-child,.cb-ref-full>.cb-line>strong:first-child{padding-left:12px}
 .cb-local .cb-local-pick{background:var(--raise);color:var(--ink);font-size:14px}
 .cb-local .cb-studio-more{align-self:flex-start;margin-left:-12px;color:var(--sub);font-size:14px}
 .cb-studio-words{display:flex;flex-direction:column;min-width:0}
 .cb-studio-solo{display:grid;grid-template-columns:200px minmax(0,1fr);gap:24px;align-items:start;padding-top:8px}
 .cb-studio-photo{position:sticky;top:8px;display:grid;gap:4px;justify-items:center}
 .cb-local .cb-studio-well{display:flex;flex-direction:column;gap:8px;width:100%;height:auto;aspect-ratio:4/5;padding:0;overflow:hidden;border-radius:12px;background:var(--raise);color:var(--sub);font-size:14px}
 .cb-studio-well img{display:block;width:100%;height:100%;object-fit:cover}
 .cb-local .cb-studio-again{color:var(--sub);font-size:14px}
 .cb-studio-solo .cb-local-line:first-of-type{border-top:0}
 @container sheet (max-width:560px){.cb-studio-solo{grid-template-columns:minmax(0,1fr);gap:16px}.cb-studio-photo{position:static;justify-self:start;width:144px}}
`)
    // Media stays local until Make. A saved slot holds a content hash, a new slot a File.
    const voiceRoles={voice:'口播',backdrop:'主画面',insert:'特写',music:'配乐'}
    const voiceAccept={voice:'.wav,.mp3,.m4a,.mp4,.mov',music:'.wav,.mp3,.m4a',backdrop:'.png,.jpg,.jpeg,.mp4,.mov',insert:'.png,.jpg,.jpeg,.mp4,.mov'}
    const voiceWords={'第 {n} 秒':'{n}s','口播里说的原话':'The exact words spoken'}
    Object.assign(en,voiceWords)
    Object.assign(zh,Object.fromEntries(Object.keys(voiceWords).map(k=>[k,k])))
    const voiceErrors={
      voice_invalid:'请检查素材格式、字幕和节拍词。',voice_silent:'没有听到人声，请换一段清晰的口播。',
      voice_unmatched:'没听到节拍词，请核对原话或换一段口播。',voice_ambiguous:'听到多次节拍词，请选一段只说一次的原话。',
      voice_model:'本地语音模型不可用，请检查安装后重试。',voice_failed:'制作没成功，请检查素材和改片机后重试。',
      voice_busy:'正在出片，等上一版做好再试。',stale:'参考或版本已更新，请重新打开。',
      voice_file:'格式不支持或文件超过 24 MiB，请重新选择。'
    }
    function voiceIssue(s){
      const fits=(value,n)=>!!value.trim()&&!/[\x00-\x1f\x7f]/.test(value)&&[...value.trim()].length<=n
      if(!fits(s.heading,20))return '标题限一行，1–20 字'
      if(!fits(s.detail,54))return '字幕限一行，1–54 字'
      if(!s.cue.trim())return '从字幕中选词'
      if(!fits(s.cue,24))return '节拍词限一行，1–24 字'
      const word=s.cue.trim(),at=s.detail.indexOf(word)
      if(at<0)return '请用字幕里的原词'
      if(at!==s.detail.lastIndexOf(word))return '节拍词出现多次，请多选几个字'
      if(!s.voice)return '请选择口播'
      if(!s.backdrop)return '请选择主画面'
      return ''
    }
    function voiceProblem(e,shots){
      const [code,id]=String(e?.code||'').split(':'),i=shots?.findIndex(s=>s.id===id)??-1
      const message=t(voiceErrors[code]||'暂时没收到结果，先看版本列表再试。')
      return i<0?message:t('第 {n} 个镜头').replace('{n}',i+1)+t('：')+message
    }
    async function voiceAsset(film,file,role,cache){
      if(!file||typeof file==='string')return file||null
      let item=cache.get(file)
      if(!item){
        const data=await new Promise((resolve,reject)=>{
          const reader=new FileReader()
          reader.onerror=reader.onabort=()=>reject({code:'voice_file'})
          reader.onload=()=>resolve(reader.result)
          reader.readAsDataURL(file)
        })
        item=await post('voice.asset',{film,data})
        if(!/^[a-f0-9]{64}$/.test(item?.asset))throw {code:'voice_invalid'}
        cache.set(file,item)
      }
      const allowed=role==='music'?['audio']:role==='voice'?['audio','video']:['image','video']
      if(!allowed.includes(item.kind))throw {code:'voice_file'}
      return item.asset
    }
    function VoiceStudio({id,version,nth,latest,reference,close,ready}){
      const root=useRef(),flight=useRef(false),assets=useRef(new WeakMap()),original=useRef()
      const [head]=useState(latest||null),[base]=useState(version?.label||null)
      const [draft,set]=useState(null),[error,warn]=useState(''),[retry,reload]=useState(0),[fileError,rejectFile]=useState('')
      const [progress,wait]=useState(''),[discard,ask]=useState(false),[result,finish]=useState(null),[selected,pick]=useState(null)
      const [recalled,recall]=useState(false)
      const busy=!!progress,fresh=!!reference,shots=draft?.shots||[],desk='voice:'+(fresh?reference.rev+':'+reference.mode:base)
      const dirty=!!draft&&!result&&(draft.language!==original.current.language||draft.music!==original.current.music||
        shots.some((shot,i)=>Object.keys(shot).some(k=>shot[k]!==original.current.shots[i][k])))
      useEffect(()=>{
        let live=true
        async function load(){
          if(!fresh&&version?.voice!==true)throw {code:'voice_invalid'}
          const project=fresh?await post('voice.draft',{film:id,rev:reference.rev,mode:reference.mode}):await request('voice',{film:id,version:base})
          if(!live)return
          if(!project?.shots?.length)throw {code:'voice_invalid'}
          original.current={...project,language:project.language||'auto',music:project.music||null,
            shots:project.shots.map(s=>({...s,heading:s.heading||'',detail:s.detail||'',cue:s.cue||'',insert:s.insert||null}))}
          // The words he had changed here before he went elsewhere. Files cannot be kept: he is told to pick them again.
          const had=formKept(id,desk),all=original.current.shots
          const same=Array.isArray(had?.shots)&&had.shots.length===all.length&&had.shots.every((s,i)=>s?.id===all[i].id)
          set(same?{...original.current,language:had.language||original.current.language,shots:all.map((s,i)=>({...s,...had.shots[i]}))}:original.current)
          recall(same&&!!had.files)
        }
        // Ignore a mount cleaned up in the same turn; do not start a second recognition job.
        Promise.resolve().then(()=>live&&load()).catch(e=>{if(live)warn(voiceProblem(e))})
        return ()=>{live=false}
      },[retry])
      useEffect(()=>{
        if(!draft||result)return
        const file=f=>!!f&&typeof f!=='string',files=recalled||file(draft.music)||shots.some(s=>file(s.voice)||file(s.backdrop)||file(s.insert))
        formKeep(id,desk,dirty||recalled?{language:draft.language,files,shots:shots.map(({id,heading,detail,cue,layout,hit})=>({id,heading,detail,cue,layout,hit}))}:null)
      },[draft])
      useLayoutEffect(()=>{root.current?.focus({preventScroll:true})},[result])
      useEffect(()=>{
        if(!busy&&!dirty)return
        const protect=e=>{e.preventDefault();e.returnValue=true}
        window.addEventListener('beforeunload',protect)
        return ()=>window.removeEventListener('beforeunload',protect)
      },[busy,dirty])
      function leave(){
        if(result)return ready(result.label)
        if(flight.current)return
        if(dirty)return ask(!discard)
        close()
      }
      function update(patch){if(!busy){ask(false);recall(false);warn('');rejectFile('');pick(null);set({...draft,...patch})}}
      const change=(s,patch)=>update({shots:shots.map(x=>s===x?{...s,...patch}:x)})
      const number=i=>t('第 {n} 个镜头').replace('{n}',i+1)
      const missing=shots.findIndex(s=>voiceIssue(s))
      async function make(){
        if(flight.current||missing>=0||!dirty||discard||fileError)return
        flight.current=true;warn('');pick(null)
        let uploading=''
        try{
          const load=(file,role,i)=>{
            uploading=(i==null?'':number(i)+' · ')+t(voiceRoles[role])
            if(file&&typeof file!=='string'&&!assets.current.has(file))wait(t('正在上传')+' · '+uploading)
            return voiceAsset(id,file,role,assets.current)
          }
          const music=await load(draft.music,'music'),items=[]
          for(const [i,s] of shots.entries()){
            items.push({id:s.id,heading:s.heading.trim(),detail:s.detail.trim(),cue:s.cue.trim(),layout:s.layout,hit:s.hit,
              voice:await load(s.voice,'voice',i),backdrop:await load(s.backdrop,'backdrop',i),insert:await load(s.insert,'insert',i)})
          }
          uploading='';wait(t('正在对齐口播并制作…'))
          const output=await post('voice.make',{film:id,head,base,...(fresh?{fresh:true}:{}),rev:reference?.rev??draft.rev,mode:reference?.mode??draft.mode,
            language:draft.language,music,shots:items})
          if(!output?.ok||!output.label)throw Error()
          formKeep(id,desk,null)
          finish(output)
        }catch(e){warn((uploading?uploading+t('：'):'')+voiceProblem(e,shots));flight.current=false}
        finally{wait('')}
      }
      function asset(s,role,i){
        const file=s[role],name=t(voiceRoles[role]),optional=role==='music'||role==='insert'
        const video=f=>f&&(typeof f==='string'?s.voiceKind==='video'||s.backdrop===s.voice:/\.(mp4|mov)$/i.test(f.name))
        const same=role==='backdrop'&&file&&file===s.voice
        function choose(file){
          if(role==='music')return update({music:file})
          const link=role==='voice'&&video(file)&&(!s.backdrop||s.backdrop===s.voice)
          change(s,{[role]:file,...(link?{backdrop:file}:{})})
        }
        const title=(i==null?'':number(i)+' · ')+name
        return div('cb-voice-asset',span('',name),
          btn(cut(same?t('口播画面'):file?file.name||t('沿用这版'):t(optional?'选填':'选择文件')),e=>e.currentTarget.nextElementSibling.click(),'cb-ref-action',{
            disabled:busy,'aria-label':title+' · '+t(file?'换素材':'选择文件'),title:voiceAccept[role]}),
          h('input',{hidden:true,type:'file',accept:voiceAccept[role],disabled:busy,'aria-label':title,onChange:e=>{
            const f=e.target.files?.[0];e.target.value='';if(!f)return
            if(!f.size||f.size>24*1024*1024||!voiceAccept[role].split(',').includes(f.name.slice(f.name.lastIndexOf('.')).toLowerCase())){
              warn('');rejectFile(title+t('：')+t(voiceErrors.voice_file)+' '+voiceAccept[role].toUpperCase().replaceAll('.','').replaceAll(',',' / '));return
            }
            choose(f)
          }}),optional&&!!file&&tool('close','移除素材',()=>choose(null),{disabled:busy,'aria-label':title+' · '+t('移除素材')}),
          role==='backdrop'&&!same&&!!video(s.voice)&&btn(t('用口播画面'),()=>choose(s.voice),'cb-ref-action',{disabled:busy}))
      }
      const select=(label,value,options,change)=>h('label',{className:'cb-voice-select'},t(label),h('select',{value,disabled:busy,onChange:e=>change(e.target.value)},
        Object.entries(options).map(([key,text])=>h('option',{key,value:key},t(text)))))
      function timing(row){
        const w=row?.window
        if(!Number.isFinite(w?.start)||!Number.isFinite(w.end))return null
        return div('cb-voice-time',h('strong',null,w.text),span('cb-clock',t('第 {n} 秒').replace('{n}',w.start.toFixed(1))))
      }
      function shot(s,i){
        const beat=reference?.plan.beats[i],frame=reference?.frames[s.source?.frame??beat?.frame]
        const last=draft.report?.shots?.find(r=>r.id===s.id),word=selected?.id===s.id&&selected.word
        const field=(name,key,props={})=>h('label',null,t(name),h(key==='detail'?'textarea':'input',{
          value:s[key],disabled:busy,onChange:e=>change(s,{[key]:e.target.value}),...props}))
        return h('section',{key:s.id,className:'cb-voice-shot','data-shot':s.id},
          div('cb-voice-guide',frame&&h('img',{src:frame.image,alt:beat?.role||number(i)}),
            div('',h('strong',null,number(i)),fresh&&s.suggestion&&div('cb-ref-observed',s.suggestion),
              !fresh&&last&&div('cb-ref-observed',base+' · '+t('口播'),timing(last)))),
          div('cb-voice-fields',field('标题','heading'),
            h('div',{className:'cb-cue-pair',onBlur:e=>{if(!e.currentTarget.contains(e.relatedTarget))pick(null)}},
              field('字幕','detail',{rows:2,placeholder:t('口播里说的原话'),onSelect:({currentTarget:x})=>{
                const word=x.value.slice(x.selectionStart,x.selectionEnd).trim();pick(word?{id:s.id,word}:null)
              }}),word?btn(t('设为节拍词'),()=>change(s,{cue:word}),'cb-cue-set cb-ref-action',{onMouseDown:e=>e.preventDefault(),disabled:busy}):
                field('节拍词','cue',{className:'cb-voice-cue',placeholder:t('从字幕中选词'),onFocus:()=>pick(null)})),
            div('cb-line',select('字幕位置',s.layout,{top:'上方',bottom:'下方'},layout=>change(s,{layout})),span('cb-grow'),
              btn(group(span('cb-switch'),t('提示音')),()=>change(s,{hit:!s.hit}),'cb-quiet cb-cue-toggle',{role:'switch','aria-checked':s.hit,disabled:busy})),
            asset(s,'voice',i),asset(s,'backdrop',i),asset(s,'insert',i)))
      }
      function form(){
        return div('cb-local-form',fresh&&div('cb-local-hint',t(draft.heard?'已在本机识别参考原声，成片按新口播对齐。':'参考只用了画面，成片按新口播对齐。')),
          div('cb-voice-global',select('口播语言',draft.language,{auto:'自动',zh:'中文',en:'英语'},language=>update({language})),asset(draft,'music')),
          shots.map(shot))
      }
      function receipt(){
        return div('cb-local-form',h('strong',null,t('节拍词在各段口播中的时间')),
          shots.map((s,i)=>h('section',{className:'cb-voice-result',key:s.id},number(i)+' · '+s.heading,
            timing(result.report?.shots?.find(r=>r.id===s.id))||div('cb-local-warning',t('未收到词时')))))
      }
      const title=result?'已做成新版':fresh?'跟口播拍':'改口播和画面'
      const hint=fileError||error||progress||(recalled?t('上次写的字都在，图片和文件要重新选。'):missing>=0?number(missing)+t('：')+t(voiceIssue(shots[missing])):t(dirty?'仅在制作时上传':'保留旧版'))
      return h('section',{className:'cb-series cb-local cb-voice',ref:root,role:'dialog','aria-label':t(title),'data-cb-guard':busy?'busy':dirty?'dirty':undefined,
        tabIndex:-1,...fileDrop(),onPointerDown:e=>e.stopPropagation(),onKeyDown:e=>{
          e.stopPropagation()
          if(e.key==='Escape'&&!e.isComposing&&!result)leave()
          if(e.key==='Tab'){
            const list=[...e.currentTarget.querySelectorAll('button,input:not([hidden]),textarea,select,summary')].filter(n=>!n.disabled&&n.getClientRects().length)
            if(e.target===e.currentTarget||e.target===(e.shiftKey?list[0]:list.at(-1))){e.preventDefault();(e.shiftKey?list.at(-1):list[0])?.focus()}
          }
        }},div('cb-line',!result&&fresh&&tool('back','返回',leave,{disabled:busy}),h('strong',null,t(title)),span('cb-grow'),
          base&&!result&&span('cb-clock',nth||base),!result&&!fresh&&tool('close','关闭',leave,{disabled:busy})),
        h('div',{className:'cb-local-scroll',key:result?'report':'form'},result?receipt():draft?form():!error&&span('cb-local-hint',t('处理中…'))),
        div('cb-local-bottom',result?group(span('cb-grow'),btn(t('查看成片'),()=>ready(result.label),'cb-primary cb-local-make')):
          discard?group(span('',t('放弃这次修改？')),btn(t('继续改'),()=>ask(false)),btn(t('放弃修改'),()=>{formKeep(id,desk,null);close()},'cb-local-warning')):
          (draft||error)&&group(h('span',{role:fileError||error?'alert':'status',className:fileError||error?'cb-local-warning':'cb-local-hint'},hint),
            fileError&&tool('close','关闭',()=>rejectFile('')),
            !draft?btn(t('重试'),()=>{warn('');reload(retry+1)},'cb-primary cb-local-make'):
              btn(t(busy?'正在制作…':error?'重试':base?'做成新版':'做第一版'),make,'cb-primary cb-local-make',{disabled:busy||!!fileError||!dirty||missing>=0}))))
    }
    STYLES.push(`
 .cb-voice{overflow-wrap:anywhere}
 .cb-voice-shot,.cb-voice-result{border-top:1px solid var(--hair);padding:16px 0}
 .cb-voice-result{margin-top:12px}
 .cb-voice-shot{display:grid;grid-template-columns:minmax(112px,24%) minmax(0,1fr);gap:16px}
 .cb-voice-guide img{display:block;width:100%;max-height:200px;object-fit:contain;border-radius:8px;margin-bottom:8px}
 .cb-voice-time{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;font-size:13px;color:var(--sub);margin-top:8px}
 .cb-voice-time strong,.cb-voice input.cb-voice-cue{color:var(--blue);font-weight:600}
 .cb-voice input::placeholder{color:var(--sub);font-weight:400}
 .cb-voice textarea,.cb-voice select{font:inherit;font-size:14px;background:var(--raise);color:var(--ink);padding:8px;border:0;border-radius:8px;min-height:44px}
 .cb-voice textarea{width:100%;display:block;padding:8px 12px;margin-top:4px}
 .cb-voice :is(select,textarea):focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
 .cb-voice .cb-quiet{width:auto;margin:0}
 .cb-voice .cb-voice-select,.cb-voice-asset,.cb-voice-global{display:flex;align-items:center;gap:8px;margin:0}
 .cb-voice-global{gap:16px;padding-bottom:12px}
 .cb-voice-asset{flex:1;font-size:13px;color:var(--sub)}
 .cb-voice-asset>span{flex:none;min-width:68px}
 .cb-voice-asset .cb-ref-action{padding:0 8px;font-size:14px;max-width:100%}
 .cb-voice-asset button:first-of-type{flex:1;justify-content:start}
 .cb-voice-asset button:not(:first-of-type){flex:none}
 @container sheet (max-width:560px){
   .cb-voice-shot{grid-template-columns:minmax(0,1fr);gap:8px}
   .cb-voice-guide{display:flex;align-items:center;gap:12px}
   .cb-voice-guide img{width:64px;max-height:96px;margin:0}
   .cb-voice-global{display:block;padding-bottom:4px}
   .cb-voice .cb-cue-pair{grid-template-columns:minmax(0,1fr) 36%;align-items:start;gap:8px}
   .cb-voice-asset>span{min-width:52px}
 }
`)
    // 画着还没交的圈（笔迹、字、帧），按片和版本记着：切到别的版本、别的片再回来，它还在（不算删）。
    const inkOk=x=>Number.isInteger(x?.frame)&&x.frame>=0&&typeof x.text==='string'&&Array.isArray(x.lines)&&x.lines.length>0&&
      x.lines.every(l=>Array.isArray(l)&&l.length&&l.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))
    // What he made and is not saved, by film and cut (`film|cut`): on this machine, or in memory when the browser will not store.
    function keptBy(prefix,ok){
      const memory=new Map(),subs=new Set(),tell=()=>subs.forEach(fn=>fn())
      return {
        get(key){
          if(memory.has(key))return memory.get(key)
          try{const x=JSON.parse(localStorage.getItem(prefix+key));if(ok(x))return x}catch{}
        },
        set(key,x){
          try{localStorage.setItem(prefix+key,JSON.stringify(x));memory.delete(key)}catch{memory.set(key,x)}
          tell()
        },
        delete(key){
          try{localStorage.removeItem(prefix+key);memory.delete(key)}catch{memory.set(key,undefined)}
          tell()
        },
        on(fn){subs.add(fn);return ()=>{subs.delete(fn)}}
      }
    }
    function useKept(store,key){
      const [rev,again]=React.useReducer(n=>n+1,0)
      useEffect(()=>store.on(again),[store])
      return React.useMemo(()=>store.get(key),[store,key,rev])
    }
    const inkKept=keptBy('cb-ink:',inkOk)
    // Circles that left the pen and have to come back: saving failed, or he took the note back. By then he may be on another
    // cut or film, so they never go straight onto the screen: each waits under the cut it was made on, and the board
    // standing there takes it up (takeOwed). Words written into the picture do the same (54-retext.js retextOwed).
    const inkOwed=keptBy('cb-ink-owed:',x=>Array.isArray(x)&&x.length>0&&x.every(inkOk))
    const inkOwe=(key,x)=>inkOwed.set(key,[...(inkOwed.get(key)||[]),x])
    function SeriesPages({id,v,nth,index,go,close,edit,studio}){
      const pages=v.series.pages,item=pages[index], [failed,broke]=useState(false)
      const ref=useRef(null)
      useLayoutEffect(()=>{ref.current?.focus({preventScroll:true})},[])
      const link=(key,title,what)=>h('a',{href:url('series',{film:id,version:v.label,item:key,name:nth+' '+t(what)}),download:true},t(title))
      return h('div',{className:'cb-series',tabIndex:-1,ref,role:'dialog','aria-label':t('看图文'),onPointerDown:e=>e.stopPropagation(),onKeyDown:e=>{
        e.stopPropagation()
        if(e.key==='Escape')close()
        if(e.key==='ArrowLeft'&&index)go(index-1)
        if(e.key==='ArrowRight'&&index+1<pages.length)go(index+1)
      }},div('cb-line',tool('close','关闭',close),span('cb-clock',nth),span('cb-grow'),h('a',{href:url('video',{film:id,version:v.label,download:1,name:nth}),download:true},t('下载视频')),link('pages','下载图文','图文'),link('project','可编辑工程','可编辑工程')),
        failed?div('cb-series-image',t('图文没加载出来')):h('img',{className:'cb-series-image',src:url('series',{film:id,version:v.label,item:item.id}),alt:item.heading,onError:()=>broke(true)}),
        div('cb-line',tool('left','上一页图文',()=>go(index-1),{disabled:index===0}),span('cb-clock',`${index+1} / ${pages.length}`),tool('right','下一页图文',()=>go(index+1),{disabled:index+1===pages.length}),span('cb-grow'),
          item.locked?span('cb-copy',t('这页已锁定')):edit&&btn(t('回到这镜改字'),()=>edit(item.id)),btn(t('直接改'),studio,'cb-primary')))
    }
    function Viewer({data:all,refresh,sid,back,bar,wide,expand,showChat}){
      // 正在「已删掉 · 恢复」里的意见，这里一处当它没有：圈和字、胶片上的环 / 点 / T / 方块、刻度、「意见」里的行同时消失；
      // 恢复就同时回来（30-chat.js forgetThings）。
      // 手删掉的那件事，它身后那颗 5 秒「撤回」也一起收走（那件事已经不在了；要拿回来点「恢复」）。
      const thingRev=useThings(e=>{if(e.type==='gone'&&e.film===all.film.id)setOffer(x=>x&&x.kind!=='drop'?null:x)})
      const data=React.useMemo(()=>({...all,notes:all.notes.filter(n=>!noteHidden(n.id))}),[all,thingRev])
      const {film,versions,notes}=data,id=film.id,latest=versions.at(-1)
      // 意见里的「加入」钮、胶片上的红点（47-mark.js）看的是输入口里的条（chipIn）；这里订阅一次，Viewer 重画时
      // 两处都会重读。冷换绑时 binding 后到，useChipRev 自己会跟着 retain 重订。
      useChipRev(sid)
      // 「今天」「昨天」：过本地午夜时 Viewer 重画一次（版本钮、版本列表、拍法面板里的 stamp 都跟着重算）。
      useMidnight()
      const [label,select]=useState(latest.label),[menu,setMenu]=useState(false),[error,fail]=useState()
      const [busy,lock]=useState(false)
      const [history,showNotes]=useState(false),[finalTold,setFinalTold]=useState(false)
      const [album,showAlbum]=useState(null)
      const [studying,inspectRef]=useState(false)
      const [output,delivered]=useState(null)
      useEffect(()=>{
        if(!output)return
        const next=versions.find(x=>x.label===output.label)
        if(!next)return
        switchTo(next.label);delivered(null)
        if(next.series?.pages?.length)showAlbum({label:next.label,index:Math.max(0,next.series.pages.findIndex(p=>p.id===output.page))})
      },[versions,output])
      const [receipt,setReceipt]=useState(null)
      const tellAdded=n=>setReceipt({source:'clapperboard-note:'+n.id,stamp:performance.now(),label})
      const receiptAt=useThingLive(sid,receipt)
      useEffect(()=>{
        if(!receipt)return
        const timer=setTimeout(()=>setReceipt(null),4000)
        return ()=>clearTimeout(timer)
      },[receipt])
      useEffect(()=>{if(!menu)setFinalTold(false)},[menu])
      const [initialInk]=useState(()=>inkKept.get(id+'|'+label))
      const [frame,setFrame]=useState(initialInk?.frame??0),[playing,play]=useState(false),[muted,mute]=useState(false)
      const [compare,split]=useState(false),[lines,draw]=useState(initialInk?.lines||[]),[drawing,pen]=useState(!!initialInk)
      const [missing,lost]=useState(false),[text,write]=useState(initialInk?.text||''),[saving,keep]=useState([]),[aim,setAim]=useState(initialInk?.aim||null)
      // Where 还不对 is still on its way to: a shot on a cut whose shot list has not come in yet.
      const [goTo,setGoTo]=useState(null)
      // The change that can still be taken back: a note just left, an answer just picked, or a circle just thrown away.
      const [offer,setOffer]=useState(null)
      // 这件事被拿掉时把它的「撤销」收着，恢复后再给一次（30-chat.js useOfferKept）。要在 offer 声明之后。
      useOfferKept(sid,all.film.id,offer,setOffer)
      // What the lamp has on the strip: shots it has something fresh about, and the shot of the bubble that is up.
      const [spots,setSpots]=useState(['','']),[glanced,setGlanced]=useState(null)
      const v=versions.find(item=>item.label===label)
      const base=versions.find(item=>item.label===v.base)||versions[versions.indexOf(v)-1]
      const {data:timeline,error:shotError,reload}=useLoad('shots',{film:id,version:label})
      const shots=timeline?.shots||[],shot=shots.find(s=>s.start<=frame&&s.end>frame)
      const video=useRef(),root=useRef(),pad=useRef()
      const [landed,setLanded]=useState(null)
      // Set while comparing: this cut waits on the last frame of a shot until the old take of it is done. It counts as playing.
      const hold=useRef(false)
      // The frame playing started from: a note already up there stays up instead of fading in again.
      const begin=useRef(-1)
      // 放大: only the film. In the page it folds both sides and the host's own sidebar (32-split.js); a board alone only has
      // the director's column to fold.
      const big=bar?.big||{on:wide,toggle:()=>expand(!wide)}
      const pending=tasksFor(data)
      const issue=!drawing&&changes(v,'open').find(x=>x.shot&&x.shot===shot?.id)?.say
      const [w,height]=v.size||[1920,1080],size=[w,height]
      const current=label===latest.label
      useEffect(()=>{
        // An ordinary first delivery has no review steps. Count it as seen only when visible.
        if(current&&film.seen!==label&&!pending.length&&!missing&&v.video&&root.current.offsetWidth){
          post('film.update',{film:id,seen:label}).then(refreshList,fail)
        }
      },[label,current])
      const canCompare=!!base?.video&&!!v.video
      const compareOn=canCompare&&compare&&!drawing
      const here=notes.filter(n=>n.version===label||n.thread?.some(m=>m.version===label&&m.by==='owner'))
      const marks=[...here.flatMap(n=>[n.kind==='frame'&&n.version===label&&Number.isFinite(n.frame)&&
        {key:n.id,frame:n.frame,strokes:n.strokes||[],text:turnNoteNo(n)?[n.comment,t('导演没改成')].filter(Boolean).join(' · '):n.comment,img:n.image&&url('image',{film:id,note:n.id}),stale:n.renderMismatch===true},
        ...(n.thread||[]).map((m,i)=>m.by==='owner'&&m.version===label&&Number.isFinite(m.frame)&&
          {key:n.id+'.'+i,frame:m.frame,strokes:m.strokes||[],text:m.text,img:m.image&&url('image',{film:id,note:n.id,n:i})})]),
        ...saving.filter(s=>s.version===label)].filter(m=>m&&m.strokes.length)
      // The picked shot and what hangs on it: its row of looks, the sample wall, 多来点 / 少来点, dots left while watching (44–47).
      const pk=usePick({id,v,label,shots,shot,frame,playing,sid,video,root,data,refresh,fail,setOffer,seek,annotate,revisit,
        blocked:compareOn||drawing||!!lines.length})
      const writing=useRef(false)
      writing.current=!!(lines.length||text)
      const ct=useCut({id,v,label,shots,sid,setOffer,fail,seek:seekWhenFree,data,muted,showChat,frame,playing,stop,go:()=>toggle(),unpick:pk.off,blocked:compareOn||drawing||!!lines.length})
      // Who is up on this board, for 「一屏只说一件事」 (21-say.js): the versions, 意见, a picked shot's row or the cut.
      const who=useAsking()
      useSayUp('versions',menu);useSayUp('notes',history);useSayUp('wall',pk.on||ct.on)
      // Playing, a note shows for a second and a half from its frame, never past the end of its shot. Started inside that
      // stretch, it fades out by the same end.
      const until=m=>Math.min(m.frame+Math.round(v.fps*1.5),shots.find(s=>s.start<=m.frame&&s.end>m.frame)?.end??v.frames)
      const shown=playing?marks.filter(m=>frame>=m.frame&&frame<until(m)).map(m=>{
        const from=begin.current>m.frame&&begin.current<until(m)?begin.current:m.frame
        return {...m,pass:(until(m)-from)/v.fps,held:begin.current===m.frame}
      }):marks.filter(m=>m.frame===frame)
      function stop(){
        if(hold.current){hold.current=false;play(false)}
        video.current?.pause()
      }
      function undo(){draw([]);write('')}
      // Throwing a circle away can be taken back.
      function drop(){
        if(lines.length)setOffer({id:'drop'+performance.now(),kind:'drop',lines,text,frame,aim})
        undo()
      }
      function quit(){drop();pen(false);setAim(null)}
      // A cut undo pill can predate the circle. Check the live draft, not the one in its closure.
      function seekWhenFree(f){if(!writing.current)seek(f)}
      function seek(f){
        stop()
        const value=limit(Math.round(f),0,v.frames-1)
        setGlanced(null)
        setFrame(value);undo()
      }
      function reset(){
        stop();split(false);quit();setMenu(false);showNotes(false)
      }
      // 每次落笔和改字就存，不能等到卸载：刷新或关页未必会跑 React 的清理。只清自己刚编辑的版本。
      const inkKey=useRef(null)
      useLayoutEffect(()=>{
        const key=id+'|'+label
        if(lines.length)inkKept.set(key,{frame,lines,text,aim})
        else if(inkKey.current===key)inkKept.delete(key)
        inkKey.current=lines.length?key:null
      },[id,label,frame,lines,text,aim])
      const owed=useKept(inkOwed,id+'|'+label)
      function takeOwed(){
        const key=id+'|'+label,[x,...rest]=inkOwed.get(key)||[]
        if(!x||lines.length||text||missing||compareOn||ct.on||!root.current?.offsetWidth)return
        rest.length?inkOwed.set(key,rest):inkOwed.delete(key)
        setOffer(o=>o?.kind==='drop'?null:o)
        seek(x.frame);pen(true);draw(x.lines);write(x.text);setAim(x.aim||null)
      }
      useEffect(()=>{if(owed)takeOwed()})
      // Words whose saving failed on this cut: the picture stands where they are, as it does for a circle.
      useLayoutEffect(()=>{
        const w=Object.values(retextOwed.get(id+'|'+label)||{})[0]
        if(w&&!writing.current&&!goTo)seek(w.frame)
      },[label])
      function switchTo(next){
        showAlbum(null)
        if(next===label&&lines.length){setMenu(false);return}
        reset()
        if(next!==label){
          select(next);lost(false);setGlanced(null);setFrame(0);setOffer(null)
          const kept=inkKept.get(id+'|'+next)
          if(kept){setFrame(kept.frame);pen(true);draw(kept.lines);write(kept.text);setAim(kept.aim||null)}
        }
      }
      useLayoutEffect(()=>{
        if(!goTo||goTo.version!==label||!timeline)return
        setGoTo(null)
        const s=shots.find(x=>x.id===goTo.shot)
        if(s)seekWhenFree((s.start+s.end-1)/2)
      },[goTo,timeline])
      function toggle(){
        if(ct.on)return ct.toggle()
        const el=video.current
        if(!el.paused||hold.current)return stop()
        if(lines.length)return
        quit();el.play().catch(e=>{if(e.name!=='AbortError')fail(e)})
      }
      useEffect(()=>{
        const el=video.current
        if(!playing)return
        let handle
        function update(_,meta){
          setFrame(Math.min(v.frames-1,Math.round(meta.mediaTime*v.fps)))
          handle=el.requestVideoFrameCallback(update)
        }
        handle=el.requestVideoFrameCallback(update)
        return ()=>el.cancelVideoFrameCallback(handle)
      },[playing,label])
      function keys(e){
        if(e.altKey||e.metaKey||e.ctrlKey||e.nativeEvent.isComposing||e.target.matches('input,textarea,[contenteditable]'))return
        if(e.key==='Escape'){
          if(history)showNotes(false)
          else if(menu)setMenu(false)
          else if(lines.length)drop()
          else if(drawing)quit()
          else if(compare)reset()
          else if(pk.on)pk.off()
          else if(big.on)big.toggle()
          else return
        }else if(e.key===' '&&!e.target.closest('button'))toggle()
        else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){if(!lines.length)seek(frame+(e.key==='ArrowLeft'?-1:1))}
        else return
        e.preventDefault();e.stopPropagation()
      }
      async function run(fn){
        if(busy)return
        lock(true);fail()
        try{await fn();await refresh();refreshList()}catch(e){fail(e)}finally{lock(false)}
      }
      function revisit(n){
        if(lines.length||!n)return
        seek(n.frame);pen(true);setAim({fromMark:n.id,frame:n.frame,version:n.version})
        root.current.focus({preventScroll:true})
      }
      function stroke(points){
        // A new circle on its way: the one thrown away before can no longer come back over it.
        if(points){setOffer(x=>x?.kind==='drop'?null:x);return draw(list=>[...list,points.map(p=>p.map(n=>Math.round(n*10)/10))])}
        if(lines.length||text.trim())return pad.current?.focus({preventScroll:true})
        quit()
      }
      function leave(comment){
        const el=video.current
        if(!sid||!lines.length||!atPicture(el,frame))return
        const fromMark=aim?.fromMark&&aim.version===label&&aim.frame===frame&&notes.find(n=>n.id===aim.fromMark&&n.kind==='mark'&&n.state==='draft'&&n.version===label&&n.frame===frame)
        const strokes=lines,owner=aim?.fromMark?null:aim,at=frame,caption=shot?.caption,key='new'+performance.now(),cut=id+'|'+label
        setAim(null)
        const payload=capture(el,v,at,strokes,comment)
        keep(list=>[...list,{key,version:label,frame:at,strokes,text:comment}])
        undo();root.current.focus({preventScroll:true})
        ;(async()=>{
          let saved=false
          try{
            const {note}=owner?.note?await post('note.update',{film:id,note:owner.note.id,rev:owner.note.rev||0,followup:payload}):
              await post('note',{film:id,kind:'frame',...payload})
            saved=true
            const ref=noteRef(id,note,{caption,fps:v.fps,size})
            if(fromMark){
              ref.fromMark=fromMark.id
              // Keep the bookmark until the real circle is safe. A failed cleanup is not a failed save.
              await post('note.update',{film:id,note:fromMark.id,delete:true}).catch(e=>{if(e.code!=='note_not_found')fail(e)})
            }
            try{insertChip(sid,ref,comment);tellAdded(note)}catch(e){fail(e)}
            if(owner){
              if(owner.index!=null)await post('ack',{film:id,version:owner.version||latest.label,kind:owner.kind,index:owner.index,state:'noted',note:note.id})
            }else setOffer({id:'note'+note.id,kind:'note',note:note.id,ref,label:comment,frame:at,lines:strokes,text:comment})
            await refresh();refreshList()
          }catch(e){if(!saved)inkOwe(cut,{frame:at,lines:strokes,text:comment,aim});fail(e)}
          finally{keep(list=>list.filter(x=>x.key!==key))}
        })()
      }
      function annotate(){
        if(drawing)return quit()
        stop();pen(true);root.current.focus({preventScroll:true})
      }
      // 撤回: a note goes back into the box under its circle, a circle thrown away comes back.
      // Only while nothing has been sent; the chip leaves the composer with it.
      async function takeBack(o){
        if(o.kind!=='drop'&&busy)return
        setOffer(null)
        // A circle comes back aimed only if it was thrown away aimed; a note that comes back is a plain circle again.
        if(o.kind==='drop'){setAim(o.aim||null);if(o.frame!==frame)seek(o.frame);pen(true);draw(o.lines);write(o.text);return}
        lock(true);fail()
        const source='clapperboard-note:'+o.note
        // The chip goes back where it was; when the box does not take it, it stays in sight over the director's column.
        const chip={source,r:o.ref,label:o.label},putBack=()=>backChip(sid,chip).then(ok=>{if(ok===false)chipAside(sid,chip)})
        let had=false
        try{
          if((await request('film',{id})).notes.find(n=>n.id===o.note)?.state!=='draft')throw Object.assign(Error('sent'),{code:'already_sent'})
          had=chipIn(sid,source)
          if(!dropChip(sid,source))throw Error('composer')
          let r
          try{r=await post('note.update',{film:id,note:o.note,rev:o.ref.rev||0,delete:true})}
          catch(e){if(had)putBack();throw e}
          // A note that went out before only loses the words not sent yet; it stays his note, nothing comes back to write.
          if(r.trimmed!=null)await refresh();else try{await refresh()}finally{inkOwe(id+'|'+label,{frame:o.frame,lines:o.lines,text:o.text,aim:null})}
          refreshList()
        }catch(e){
          // Already sent: there is nothing to take back. The circle stays a note, the page catches up, the pill is gone.
          // The host busy for a moment: the pill comes back so he can press it again.
          if(e.code==='already_sent')try{await refresh();refreshList()}catch(e2){fail(e2)}
          else{if(e.code==='try_again')setOffer(o);fail(e)}
        }finally{lock(false)}
      }
      // 「撤销」刚加入的这件事 = 和垃圾桶、手删同一条路（undoThing：出「已删掉 · 恢复」，恢复后这颗撤销也回来）。
      // 不是整件拿掉的（拿回扔掉的圈、改回上一步、没有条的）照旧走它自己的 act / takeBack。
      const undoPill=offer&&h(Undo,{key:offer.id,act:()=>{
        const going=offer.kind!=='drop'&&undoThing(sid,id,offer)
        if(going){fail();return going.catch(fail)}
        return offer.act?(setOffer(null),offer.act()):takeBack(offer)
      },gone:()=>setOffer(x=>x===offer?null:x)})
      // 还不对 from the lamp: circle on the shot it is about; the circle follows up his note or answers the change, on the
      // cut it was about. A reply about another cut names only the shot: go to that cut, then (goTo, above) to the middle
      // of the shot once that cut's shot list is in, unless he has started circling by then.
      function again(item){
        const s=item.version===label&&shots.find(x=>x.id===item.at?.shot),f=item.at?.frame??(s?(s.start+s.end-1)/2:null)
        setGoTo(null)
        if(item.version!==label){switchTo(item.version);if(Number.isFinite(f))setFrame(Math.round(f));else if(item.at?.shot)setGoTo({version:item.version,shot:item.at.shot})}
        else{reset();if(Number.isFinite(f))seek(f)}
        setAim({...(item.noteId?{note:{id:item.noteId,rev:notes.find(n=>n.id===item.noteId)?.rev||0}}:{kind:item.kind,index:+item.id.split(':').pop()}),version:item.version})
        pen(true);root.current.focus({preventScroll:true})
      }
      // A choice on a sample wall or a pick on a card, as Host has it now: the chip that choice makes (the same builder,
      // under its wall's / card's key), or null. Only a successful lookup can establish that a note is ordinary.
      async function boardChip(n){
        const list=async path=>{
          const x=await request(path,{film:id})
          if(!Array.isArray(x))throw Error('bad response')
          return x
        }
        if(n.kind==='frame'&&!n.strokes?.length){
          const w=(await list('samples')).find(x=>x?.noteId!=null&&x.noteId===n.id)
          if(w?.picked?.length)return wallChip(id,w,w.picked,n,shots.find(s=>s.id===w.shot)?.caption)
        }
        if(n.kind==='film'){
          const c=(await list('cards')).find(x=>x?.locked?.noteId!=null&&x.locked.noteId===n.id)
          if(c&&Number.isInteger(c.locked.n))return castChip(id,c,c.locked.n,n)
        }
        return null
      }
      async function addAgain(n){
        const added=()=>{tellAdded(n);showNotes(false)}
        try{
          const latest=n.thread?.at(-1)
          if(n.state==='draft'&&latest?.by==='owner'){
            const shot=shots.find(s=>s.id===(latest.shot||n.shot)?.id)
            const ref=noteRef(id,n,{caption:shot?.caption,fps:v.fps,size})
            insertChip(sid,ref,ref.words||t('意见'))
            return added()
          }
          if(n.decision?.id){
            const fresh=await rebuiltAnswer(id,n)
            insertChip(sid,fresh.r,fresh.label)
            return added()
          }
          // A line he changed and a new angle come back as the chips they were (改字 / 换个角度, under their keys).
          const at=shots.find(s=>s.id===n.shot?.id),nv=versions.find(x=>x.label===n.version)||v
          if(n.kind==='text'&&n.text&&n.shot){
            putChip(sid,'retext:'+id+':'+nv.label+':'+n.shot.id+':'+n.text.id,retextRef(id,n,at,nv),noteName(n,shots,nv.fps,t))
            return added()
          }
          if(n.kind==='camera'&&n.recam&&n.shot){
            putChip(sid,'recam:'+id+':'+nv.label+':'+n.shot.id,recamRef(id,nv.label,n,{caption:at?.caption,fps:nv.fps}),t('换个角度'))
            return added()
          }
          // Explicitly adding a bare bookmark from the list is different from jumping to it on the strip.
          if(n.kind==='mark'&&!n.comment&&Number.isFinite(n.frame)){
            const s=shots.find(x=>x.start<=n.frame&&x.end>n.frame)
            insertChip(sid,{...noteRef(id,n,{caption:s?.caption,fps:v.fps,size}),words:'看的时候在这里点了一下'},s?.caption||time(n.frame/v.fps))
            return added()
          }
          // A choice on a wall or a card comes back under its key, so clearing the wall or picking again takes it out.
          const own=await boardChip(n)
          // The list can still show a replaced sample or a setting kept temporarily for Undo.
          if(n.kind==='film'||n.kind==='frame'&&!n.strokes?.length)
            await post('composer.check',{film:id,kind:'note',id:n.id,rev:n.rev||0})
          if(own){putChip(sid,own.key,own.r,own.label);added();showChat?.();return}
          const r=n.decision?.final?{kind:'note',film:id,id:n.id,rev:n.rev,version:n.decision.final,final:stamp(versions.find(x=>x.label===n.decision.final)?.at||v.at)}:
            noteRef(id,n,{caption:shots.find(s=>s.id===n.shot?.id)?.caption,fps:v.fps,size})
          insertChip(sid,r,r.final?t('定稿'):r.words||t('意见'))
          added();showChat?.()
        }catch(e){fail(e)}
      }
      // A note not sent yet can be thrown away here at any time; its chip leaves the composer with it.
      async function discard(n){
        if(busy)return
        lock(true);fail()
        try{
          // 同一条路（30-chat.js forgetThings）：分身马上没，后台答应了条才走，拒删条不动；出「已删掉 · 恢复」。
          const source='clapperboard-note:'+n.id
          await forgetThings(sid,[sid&&chipAt(sid,source)||{source,r:{kind:'note',film:id,id:n.id,rev:n.rev},label:'',absent:true}],{inComposer:true})
        }catch(e){if(e.code!=='already_sent')fail(e)}
        finally{lock(false)}
      }
      // 意见 with nothing left in it (the last one deleted, another cut) closes by itself: an empty list has nothing to say.
      useEffect(()=>{if(history&&!here.length)showNotes(false)},[!!history,here.length])
      // 一条没发的意见现在在哪（30-chat.js thingState）：没加入的才给「加入」；刚发出去、后台还没对上账的两个钮都不给。
      const noteAt=n=>n.state==='draft'?thingState(sid,n,all.composing):''
      const noteList=history&&div('cb-pop cb-stack',div('cb-line',t('意见'),span('cb-grow'),tool('close','关闭',()=>showNotes(false))),
        // 导演答复「没改」的那条（后台回执，18-turn.js turnNoteNo）：这一行写明「导演没改成」和它给的一句原因，
        // 「再说一句」直接进圈注追评（和灯里「不行，我来圈」同一条路 again）。
        here.map(n=>{
          const row=noteRound(n),same=row.version===label,cutVersion=same?v:versions.find(x=>x.label===row.version)
          function viewRound(){
            if(same){reset();if(Number.isFinite(row.frame))seek(row.frame)}
            else if(cutVersion){switchTo(row.version);if(Number.isFinite(row.frame))setFrame(row.frame)}
          }
          return h('div',{className:'cb-line cb-note'+(turnNoteNo(n)?' cb-note-no':''),key:n.id,
          ref:history.id===n.id&&history.at===n.answer?.at&&turnNoteNo(n)?history.ref:null},
          row.image&&btn(h('img',{src:url('image',{film:id,note:n.id,...(row!==n?{n:row.index}:{})}),alt:''}),viewRound,'',{'aria-label':t('查看'),disabled:!!lines.length||!cutVersion}),
          cut(noteName(row,same?shots:[],cutVersion?.fps,t)),turnNoteNo(n)&&span('cb-note-state',t('导演没改成')),span('cb-grow'),
          turnNoteNo(n)&&sid&&btn(t('再说一句'),()=>{showNotes(false);again({version:row.version,at:{frame:row.frame,shot:row.shot?.id},noteId:n.id})},'',{disabled:busy}),
          noteAt(n)==='out'&&sid&&btn(t('加入'),()=>addAgain(n),'',{disabled:busy,title:t('加入要发的话')}),
          (noteAt(n)==='out'||noteAt(n)==='unsent')&&tool('trash','不要这条',()=>discard(n),{disabled:busy}),
          turnNoteNo(n)?.why&&h('p',{className:'cb-note-why'},t('导演说：')+words(saidBody(turnNoteNo(n).why))))
        }))
      // Skimming the strip shows that frame in the picture while stopped; the position stays and leaving puts it back.
      // The picture while stopped is always the one frame state says: a hovered frame, else the playhead. One effect
      // seeks it, so a hover, a press (seek) and leaving in the same move only ever seek to what is on screen last.
      // A skim asks for many frames in a row: one seek at a time, and when it lands the last frame asked for is shown.
      function glance(f){
        const el=video.current,still=el&&!playing&&!compareOn&&!drawing&&!lines.length&&!missing
        setGlanced(still?f:null)
      }
      const shownFrame=glanced??frame
      // No second queue: React dispatches seeked to the latest committed listener, even when a
      // press merely promotes a hover and shownFrame never changes. currentTime alone reports
      // the destination before the decoder has a picture for it.
      function atPicture(el,f){
        return !!el&&el.paused&&!el.seeking&&el.readyState>=2&&Math.abs(el.currentTime-(f+.35)/v.fps)<=.001
      }
      function syncPicture(){
        const el=video.current
        if(!el||playing||!el.paused)return
        const time=(shownFrame+.35)/v.fps
        if(el.readyState>=1&&!el.seeking&&Math.abs(el.currentTime-time)>.001)el.currentTime=time
        setLanded(atPicture(el,shownFrame)?shownFrame:null)
      }
      useLayoutEffect(syncPicture,[shownFrame,playing,v.fps,label,v.video])
      const ready=!playing&&landed===shownFrame&&atPicture(video.current,shownFrame)
      const onStrip=k=>k.startsWith(label+'/')?k.slice(label.length+1):null
      const ideas=spots[0].split(' ').map(onStrip).filter(Boolean),lit=onStrip(spots[1])
      // The buttons either side of play: the start of this shot (or the one before, when already there), the next shot.
      function skip(dir){
        const i=shots.indexOf(shot),to=dir<0?(shot&&frame-shot.start>v.fps/2?shot:shots[i-1]):shots[i+1]
        if(to)seek(to.start)
        else seek(dir<0?0:v.frames-1)
      }
      // 「第 3 版 · 今天 09:52」: which cut he is looking at, in words (the time alone read as a date picker).
      const nth=item=>t('第 {n} 版').replace('{n}',versions.indexOf(item)+1),nthFull=item=>versionName(item.label,versions,null,t)
      // 定稿: which cut is the final one shows on its row and on the head's button. Until the 定稿 chip has gone to the
      // director it says so (还没发): he has only noted it. Where the chip is comes from thingLive, like everywhere.
      const finalNote=film.final?notes.findLast(n=>n.decision?.final===film.final):null
      const finalLive=finalNote?thingLive(sid,{key:'final:'+id,source:'clapperboard-note:'+finalNote.id}):''
      const finalSent=!!film.final&&finalLive!=='unsent'&&finalLive!=='queued'&&finalNote?.state!=='draft'
      const finalTag=item=>film.final===item.label&&span('cb-final-tag'+(finalSent?'':' unsent'),t(finalSent?'定稿':'定稿 · 还没发'))
      const versionTip=nth(v)+(film.final===label?' · '+t(finalSent?'定稿':'定稿 · 还没发'):'')+' · '+stamp(v.at)
      const versionButton=btn(group(span('cb-version-cover',h(Cover,{film,label}),film.final===label&&finalSent&&span('cb-final-tag',t('定稿'))),span('cb-version-n',nth(v)),cut(stamp(v.at)),icon('down')),
        ()=>{showNotes(false);setMenu(!menu)},'cb-version',{'aria-expanded':menu,...tipOf(versionTip,'right'),'aria-label':versionTip+t('。点开：换一版看、拆参考、下载、设为定稿')})
      const cover=shots[Math.min(3,shots.length-1)]
      // 「设为定稿」下面那句：跟着定稿那条现在真到哪了走（30-chat.js thingLive），条被删了就回到原来那句。
      const finalChip=sid?chipAt(sid,'final:'+id):null,finalAt=thingLive(sid,{source:finalChip?.r?.version===label?finalChip.source:finalTold&&finalTold.label===label?finalTold.source:''})
      const openStudy=()=>{stop();showNotes(false);setMenu(false);inspectRef(true)}
      const editVoice=()=>{stop();showNotes(false);setMenu(false);inspectRef('voice')}
      const made=(label,page)=>{inspectRef(false);delivered({label,page});refresh();refreshList()}
      const studyBlocked=!!lines.length||drawing||ct.on
      const stack=menu&&div('cb-pop cb-stack cb-versions',div('cb-line',h('b',null,t('这部片的每一版')),span('cb-grow'),tool('close','关闭',()=>setMenu(false))),
        div('cb-versions-list',versions.slice().reverse().map(item=>btn(group(h(Cover,{film,label:item.label}),
          div('cb-copy',h('b',null,nthFull(item)+' · '+stamp(item.at),finalTag(item)),words(item.say)),item.label===label&&icon('check')),
          ()=>switchTo(item.label),'cb-versionrow',{key:item.label}))),
        div('cb-versions-acts',
          v.voice===true&&btn(group(icon('volume'),div('cb-copy',h('b',null,t('改口播和画面')))),editVoice,'cb-versions-act',{disabled:studyBlocked}),
          btn(group(icon('filmFile'),div('cb-copy',h('b',null,t('拆参考')))),openStudy,'cb-versions-act',{disabled:studyBlocked}),
          v.series?.pages?.length>0&&btn(group(icon('right'),div('cb-copy',h('b',null,t('看图文')+' · '+v.series.pages.length))),()=>{
            stop();setMenu(false);showAlbum({label,index:Math.max(0,v.series.pages.findIndex(p=>p.id===shot?.id))})
          },'cb-versions-act',{disabled:!!lines.length||drawing||ct.on}),
          v.video&&h('a',{className:'cb-versions-act',href:url('video',{film:id,version:label,download:1,name:nth(v)}),download:true,title:t('把正在看的这一版存到电脑上')},icon('download'),
            div('cb-copy',h('b',null,t('下载')))),
          // Already the final cut and the director knows: nothing left to press here (Host has no way to take it back).
          sid&&!(film.final===label&&finalSent)&&btn(group(icon('check'),div('cb-copy',h('b',null,t('设为定稿')),
              t(finalAt==='unsent'||finalAt==='queued'?saidLive(finalAt):film.final===label?'这一版已经是定稿':saidLive(finalAt)||'告诉导演：这一版就是最后一版'))),()=>run(async()=>{
            // One 定稿 chip in the composer (final:<film>), the note Host answers with: its draft rewritten, or a new note after
            // one that went out. Any other 定稿 chip still there (put back from the list) leaves too; one that cannot come
            // out stops it before Host is asked, so the old one never goes out instead.
            const key='final:'+id,others=notes.filter(n=>n.decision?.final!=null).map(n=>'clapperboard-note:'+n.id).filter(s=>chipAt(sid,s))
            if(![key,...others].every(k=>chipFree(sid,k)))throw chipStuck()
            const expected=expectedDraft(notes.findLast(n=>n.decision?.final&&n.state==='draft'))
            const {note}=await post('decide',{film:id,final:label,expected})
            for(const s of others)if(s!=='clapperboard-note:'+note.id&&chipAt(sid,s)?.r?.key!==key)takeChip(sid,s)
            putChip(sid,key,{kind:'note',film:id,id:note.id,rev:note.rev,version:label,final:stamp(v.at),see:cover?[rel('thumb',{film:id,version:label,shot:cover.id})]:[]},t('定稿'))
            setFinalTold({source:'clapperboard-note:'+note.id,label});showChat?.()
          }),'cb-versions-act',{disabled:busy||film.final===label})),
        )
      // In the page: the films rail's switch first, the lamp and the director's column (when folded) last. In between, what
      // tells the film (title, version, story, cast, 看新版), then his cut. Who gives way when the head is short of
      // room, and in what order, is decided in one place: 85-head.js.
      const head=div('cb-head',bar?bar.rail:back&&tool('back','片库',back),
        div('cb-head-mid'+([...film.title].reduce((w,c)=>w+(c.codePointAt(0)>0x2e7f?1:.62),0)>4.2?' cb-head-long':''),cut(film.title),versionButton,
          h(StoryEntry,{id,sid,talk:showChat}),h(CastEntry,{id,sid,still:!playing&&!compareOn&&!drawing&&!lines.length&&!pk.on&&!ct.on,aside:pk.on||ct.on})),
        span('cb-grow'),ct.head,
        h(Lamp,{data,sid,playing,label,switchTo,atWork:turnDoing(film),still:!playing&&!compareOn&&!drawing&&!lines.length&&!pk.on&&!ct.on,cover:menu||history,aside:pk.on||ct.on,refresh,again,fail,
          report:(list,pin)=>setSpots([list,pin])}),bar?.chat)
      // The film's own tools stay where they are when a shot is picked (圈一下 does not turn into 画风 under his hand, 意见
      // is still there, 撤销 keeps its place); the shot's tools come as a row of their own right under them.
      const actions=group(
        div('cb-tools',div('cb-group',
          sid&&btn(group(icon('pen'),t('圈一下')),()=>{if(pk.on)pk.off();if(tipHub.state.cur==='first-cut')tipDo({type:'dismiss',key:'first-cut'});annotate()},drawing?'cb-on cb-pen':'cb-pen',{'aria-pressed':drawing,'data-tip':t(drawing?'在画面上圈出要改的地方，再写一句':'在画面上圈出要改的地方，写一句给导演'),'data-tip-at':'right'}),
          canCompare&&btn(group(icon('compare'),t('和上一版比')),()=>{if(pk.on)pk.off();quit();split(!compareOn)},compareOn?'cb-on':'',{'data-tip':t('这一版和上一版并排着看'),disabled:!!lines.length}),
          !!here.length&&btn(group(icon('chat'),t('意见')),()=>{stop();setMenu(false);showNotes(!history)},history?'cb-on':'',{'aria-expanded':history,'data-tip':t('你在这一版上圈过、说过的')})),
          // 拆参考 lives with the versions (the menu on the version button): one place, and this row stays short.
          span('cb-grow'),
          v.voice===true&&!studyBlocked&&!pk.on&&!offer&&btn(t('改口播和画面'),editVoice,'cb-series-open'),
          v.series?.pages?.length>0&&!drawing&&!lines.length&&!ct.on&&btn(t('视频和图文'),()=>{
            stop();showNotes(false);setMenu(false);showAlbum({label,index:Math.max(0,v.series.pages.findIndex(p=>p.id===shot?.id))})
          },'cb-series-open'),undoPill),
        pk.on&&pk.row())
      const spot=spotOf(lines,size)
      const phrases=spot?[spot.y>70||spot.x<12||spot.x>88?'被切掉了':/字幕|标题|字样/.test(shot?.caption)?'字太小':'挡住了',
        shot&&shot.end-shot.start<=48?'太快':'太暗','不要这个']:[]
      const inking=!!sid&&drawing&&!missing&&!!v.video
      // The pen is in his hand: no first-time note comes up over the picture or the phrases (21-say.js).
      useSayUp('drawing',inking)
      const stage=div('cb-stage',h('div',{className:'cb-frame'},
        h('video',{ref:video,playsInline:true,src:v.video?media(id,label):undefined,muted,
          onPlay:()=>{begin.current=frame;play(true)},onPause:()=>hold.current||play(false),onError:()=>lost(true),
          onSeeked:syncPicture,
          onLoadedMetadata:syncPicture,onLoadedData:syncPicture}),
        ct.layer,
        (missing||!v.video)?div('cb-error',t('成片不在了')):
        compareOn?h(Compare,{film:id,base,video,playing,shots,v,hold,stop,close:()=>split(false)}):
        group(pk.cover,ct.plain&&h(Recam,{film:id,v,shot,frame,pk,playing,video:ready&&shownFrame===frame?video:{current:null},sid,notes,setOffer,refresh,fail}),!!shown.length&&h(Said,{marks:shown,size}),
          inking?ready&&shownFrame===frame&&h(Ink,{size,lines,stroke}):h('button',{className:'cb-stop','aria-label':t(playing?'暂停':'播放'),onClick:()=>pk.press()||toggle()}),
          inking&&!!lines.length&&h(Write,{key:lines.length,strokes:lines,size,area:pad,phrases,text,edit:write,leave,
            undo:()=>{drop();root.current.focus({preventScroll:true})}}),
          !pk.cover&&ct.plain&&h(Retext,{id,v,label,shot,frame:ready?shownFrame:-1,playing,sid,video,notes,refresh,reload,fail,setOffer,tellAdded,off:inking||!!lines.length})),
          issue&&!lines.length&&!drawing&&div('cb-say',issue),
          // 「不行，我来圈」 just pressed: the pen is on, the picture says what to do with it.
          inking&&!!aim&&!aim.fromMark&&!lines.length&&div('cb-say cb-say-redo',t('圈出哪里不行，写一句'))))
      const panel=pk.wall
      const transport=div('cb-transport',
        clockRow({at:glanced??frame,end:v.frames,fps:v.fps,still:!playing&&glanced==null,name:panel&&shot&&textCaption(shot,label,notes)}),
        div('cb-deck',tool('left','上一个镜头',()=>skip(-1),{disabled:!!lines.length}),
          btn(h(PlayIcon,{playing}),toggle,'cb-play',{'aria-label':t(playing?'暂停':'播放'),disabled:!!lines.length||missing}),
          tool('right','下一个镜头',()=>skip(1),{disabled:!!lines.length})),
        div('cb-util',tool(muted?'mute':'volume',muted?'声音':'静音',()=>mute(!muted),muted?{'data-on':''}:{}),tool(big.on?'fold':'expand',big.on?'缩小':'放大',big.toggle,{'aria-pressed':!!big.on})))
      // What a press anywhere else puts away: the versions, the notes, a circle not begun, the picked shot. In the 现在 row
      // that waits for the click (before the button's own): what goes away can move the row, and a press that is let go
      // beside the button is no click, so 看看 did nothing.
      const putAway=e=>{
        if(menu&&!e.target.closest('.cb-stack,.cb-version'))setMenu(false)
        if(history&&!e.target.closest('.cb-stack,.cb-tools'))showNotes(false)
        if(drawing&&!lines.length&&!text.trim()&&!e.target.closest('.cb-frame,.cb-pen,.cb-undo,[data-cut-undo]'))quit()
        pk.away(e)
      }
      return h('section',{ref:root,className:'cb-view'+(w/height<1.34?' cb-tall':'')+(big.on?' cb-big':'')+(glanced!=null?' glancing':'')+(sayNow({panel:sayPanel(who),bubble:who.bubble,turn:'waiting'}).turn?'':' cb-say-nowait'),style:{'--ar':w/height},tabIndex:0,
        onKeyDown:e=>{if(glanced!=null)glance(null);keys(e)},onPointerDown:e=>{
        if(!e.target.closest('input,textarea,button,a'))root.current.focus({preventScroll:true})
        if(!e.target.closest('.cb-turn-row'))putAway(e)
      },onClickCapture:e=>{if(e.target.closest('.cb-turn-row'))putAway(e)}},head,div('cb-screen',stage,
          receipt?.label===label&&receiptAt&&!inking&&!playing&&h('div',{style:{position:'relative',height:0,pointerEvents:'none',zIndex:2}},
            h('div',{style:{position:'absolute',right:16,bottom:4,padding:'2px 8px',background:'var(--raise)',borderRadius:16}},h(SaidLive,{key:receipt.stamp,at:receiptAt}))),
          div('cb-under',actions,
          // 「现在轮到谁」那一行（18-turn.js）：工具行下面，一直占着这一行的高（它出来、走掉，画面不动）。
          h(TurnLine,{film,data:all,sid,viewing:label,refresh,goLatest:()=>switchTo(latest.label),showChat,
            openNotes:(version,target)=>{
              if(!versions.some(x=>x.label===version))return
              if(version!==label)switchTo(version)
              stop();setMenu(false);showNotes(target)
            },
            openLamp:()=>openLamp(id)})),
          panel),
        div('cb-desk',h(Strip,cutStrip(ct,{film:id,v,shots,captionOf:s=>textCaption(s,label,notes),current:shot,marks,ideas,lit,frame,size,seek,glance,disabled:!!lines.length,
          picked:pk.id,stamp:pk.stamp,pins:pk.pins,pick:pk.pick})),cutDeck(ct,transport,!!panel)),stack,noteList,
        studying==='voice'&&v.voice===true&&h(VoiceStudio,{id,version:v,nth:nth(v),latest:latest.label,close:()=>inspectRef(false),ready:made}),
        studying===true&&h(ReferenceDesk,{id,sid,connect:showChat,version:v,nth:nth(v),latest:latest.label,close:()=>inspectRef(false),ready:made}),
        album?.label===label&&album.studio&&h(SeriesStudio,{id,version:v,nth:nth(v),latest:latest.label,index:album.index,close:()=>showAlbum({...album,studio:false}),ready:(label,page)=>{delivered({label,page});refresh();refreshList()}}),
        album?.label===label&&!album.studio&&v.series?.pages?.[album.index]&&h(SeriesPages,{key:label+album.index,id,v,nth:nth(v),index:album.index,go:index=>showAlbum({label,index}),close:()=>showAlbum(null),studio:()=>showAlbum({...album,studio:true}),
          edit:sid&&shots.length?target=>{const s=shots.find(x=>x.id===target);if(!s)return;showAlbum(null);if(pk.on)pk.off();split(false);seek(Math.floor((s.start+s.end)/2))}:null}),
        failure(shotError,reload),error&&h(Notice,{err:error,onClose:fail}))
    }
    // ------------------------------------------------------------------ playing his cut (task AG)
    // Two videos take turns. The one showing plays its clip; the other already sits on the first frame of the next clip.
    // At a clip's last frame the showing one stops there (a beat holds that frame), the other starts and is shown once its
    // first frame is up, so nothing goes black between clips. data-switch on the layer keeps the last switches, in ms.
    function CutPlayer({ct}){
      const a=useRef(),b=useRef(),box=useRef(),run=useRef({show:0}),live=useRef(ct)
      live.current=ct
      const els=()=>[a.current,b.current]
      const fpsOf=s=>s.fps||live.current.fps
      const srcOf=s=>s.shelf?s.src:media(live.current.film,s.version)
      function put(el,s,local){
        const src=srcOf(s)
        if(el.dataset.src!==src){el.dataset.src=src;el.src=src}
        const time=(s.start+s.in+local+.35)/fpsOf(s)
        if(Math.abs(el.currentTime-time)>.001)el.currentTime=time
      }
      function showEl(i){
        run.current.show=i
        els().forEach((el,k)=>{el.style.opacity=k===i?1:0})
      }
      useLayoutEffect(()=>showEl(0),[])
      const sig=ct.segs.map(s=>[s.key,s.version,s.in,s.out,s.hold].join(':')).join(' ')
      const shown=ct.glanced??ct.pos
      useEffect(()=>{
        if(ct.playing||!ct.segs.length)return
        const s=ct.segAt(shown)
        put(els()[run.current.show],s,limit(shown-s.at,0,s.len-1))
      },[shown,ct.playing,sig])
      useEffect(()=>{
        if(!ct.playing||!ct.segs.length)return
        // The two videos as they are now: leaving (另一部片, 导演) takes the refs away before this cleans up, so the
        // cleanup stops these same two, never whatever the refs hold by then.
        const pair=els(),r=run.current,segs=live.current.segs,calls=[]
        if(!pair[0]||!pair[1])return
        let stopped=false,raf=0,el,i
        const call=(e,fn)=>calls.push([e,e.requestVideoFrameCallback(fn)])
        const setPos=f=>live.current.setPos(f)
        // Something else stopping the picture (the drawer or the chat pause every video on the board) stops his cut as
        // well, so the button says so and one press plays it again. Pauses of our own are marked; a file's end is none.
        const ours=new Set()
        const rest=e=>{if(!e.paused)ours.add(e);e.pause()}
        const go=e=>{ours.delete(e);e.play().catch(()=>{})}
        const halt=ev=>{const e=ev.target;if(ours.delete(e)||stopped||e.ended||e!==el)return;live.current.setPlaying(false)}
        pair.forEach(e=>e.addEventListener('pause',halt))
        function ready(k){if(segs[k])put(pair[1-r.show],segs[k],0)}
        function start(k,local){
          i=k;el=pair[r.show]
          const s=segs[k]
          if(local>=s.len){put(el,s,s.len-1);r.t=performance.now();return hold(k,local-s.len)}
          put(el,s,local);ready(k+1)
          go(el)
          call(el,watch)
        }
        function watch(now,meta){
          if(stopped)return
          const s=segs[i],local=Math.round(meta.mediaTime*fpsOf(s))-(s.start+s.in)
          setPos(s.at+limit(local,0,s.len-1))
          if(local>=s.len-1){rest(el);r.t=performance.now();return hold(i,0)}
          call(el,watch)
        }
        function hold(k,done){
          const s=segs[k]
          if(!(s.hold>done))return next(k)
          const t0=performance.now()
          const tick=()=>{
            if(stopped)return
            const f=done+(performance.now()-t0)/1000*fpsOf(s)
            if(f>=s.hold){r.t=performance.now();return next(k)}
            setPos(s.at+s.len+Math.floor(f));raf=requestAnimationFrame(tick)
          }
          raf=requestAnimationFrame(tick)
        }
        function next(k){
          const n=k+1
          if(n>=segs.length){stopped=true;setPos(segs.at(-1).end-1);return live.current.setPlaying(false)}
          const other=pair[1-r.show],t0=r.t
          i=n;el=other
          put(other,segs[n],0)
          go(other)
          call(other,(now,meta)=>{
            if(stopped)return
            const old=pair[r.show]
            showEl(1-r.show);rest(old)
            const ms=Math.round(performance.now()-t0),box_=box.current
            if(box_)box_.dataset.switch=[...(box_.dataset.switch||'').split(' ').filter(Boolean).slice(-11),ms].join(' ')
            ready(n+1)
            watch(now,meta)
          })
        }
        const k=segs.indexOf(live.current.segAt(live.current.pos))
        start(Math.max(0,k),live.current.pos-segs[Math.max(0,k)].at)
        return ()=>{
          stopped=true;cancelAnimationFrame(raf)
          for(const [e,id] of calls)e.cancelVideoFrameCallback(id)
          pair.forEach(e=>e.removeEventListener('pause',halt))
          pair.forEach(e=>e.pause())
        }
      },[ct.playing,sig])
      return h('div',{ref:box,className:'cb-cut-layer'},
        h('video',{ref:a,playsInline:true,muted:ct.muted,preload:'auto'}),
        h('video',{ref:b,playsInline:true,muted:ct.muted,preload:'auto'}))
    }
    const CSS=`
@keyframes cb-arrive{from{opacity:0;transform:translateY(5px) scale(.98)}to{opacity:1;transform:none}}
@keyframes cb-toast-nudge{0%,100%{transform:none}18%{transform:translateX(-4px)}36%{transform:translateX(4px)}54%{transform:translateX(-3px)}72%{transform:translateX(2px)}}
@keyframes cb-breathe{50%{opacity:.5;transform:scale(.75)}}
@keyframes cb-ping{from{opacity:.5;transform:scale(1)}to{opacity:0;transform:scale(2.75)}}
@keyframes cb-pass{from{opacity:0}15%{opacity:1}75%{opacity:1}to{opacity:0}}
@keyframes cb-life{to{transform:scaleX(0)}}
/* lamp */
@keyframes cb-lit{from{transform:scale(.9)}}
@keyframes cb-rays{from{opacity:0;transform:scale(.55)}}
@keyframes cb-shine{from{opacity:0}}
@keyframes cb-grow{from{opacity:0;transform:scale(.2)}}
@keyframes cb-shrink{to{opacity:0;transform:scale(.2)}}
@keyframes cb-pop{from{opacity:0;transform:scale(.92)}}
@keyframes cb-land{from{transform:scale(1.06)}}
@keyframes cb-spark{from{opacity:0;transform:translate(calc(var(--dx) * -.5),calc(var(--dy) * -.5))}18%,55%{opacity:1}to{opacity:0;transform:translate(var(--dx),var(--dy))}}
@scope (.cb-page) to (.cb-chat > *){
 :scope{
  --paper:var(--dsw-alias-bg-base);--ink:var(--dsw-alias-label-primary);--edge:var(--dsw-alias-border-l1);
  --panel:var(--dsw-alias-bg-layer-1);--black:var(--dsw-alias-bg-presentation-stage);--white:var(--dsw-alias-label-on-color);
  --sub:color-mix(in oklab,var(--ink) 76%,var(--paper));--tray:color-mix(in oklab,var(--ink) 5%,var(--paper));
  --chip:color-mix(in oklab,var(--ink) 10%,var(--paper));--accent:var(--dsw-alias-state-business-primary);
  --blue:color-mix(in oklch,var(--accent) 62%,var(--white));--focus:color-mix(in oklab,var(--accent) 72%,var(--ink));
  --pink:color-mix(in oklch,color-mix(in oklch,var(--dsw-alias-state-error-secondary) 60%,var(--accent)) 76%,var(--white));
  --shadow:0 8px 30px color-mix(in oklab,var(--black) 17%,transparent),0 0 0 1px var(--edge);
  --curve:cubic-bezier(.2,1.1,.4,1);
   /* The one scale. Words: a title, a sentence he must read, a control, a small note. Corners: a tag or a cell, a picture, a
      field or a row, a panel, a pill. Nothing on the board uses another size (test/scale.test.js). */
   --f-title:22px;--f-lead:16px;--f-text:14px;--f-small:13px;
   --r-s:4px;--r-m:8px;--r-l:12px;--r-xl:16px;--r-full:999px;
  height:100%;min-height:0;min-width:0;position:relative;isolation:isolate;container:cb-shell / inline-size;
  color:var(--ink);background:var(--paper);font:400 var(--f-text)/1.45 -apple-system,system-ui,sans-serif;
  user-select:none;-webkit-tap-highlight-color:transparent;overflow:hidden
 }
 /* The host draws every corner as a squircle, which turns a pill into a block. As in the host's own pills, ours are round. */
  *,*::before,*::after{corner-shape:round}
  *{box-sizing:border-box;min-width:0;scrollbar-width:thin;scrollbar-color:var(--edge) transparent}
 button,input,a{font:inherit;color:inherit;border:0;background:none;margin:0;outline:none;accent-color:var(--focus);caret-color:var(--focus)}
 input{min-height:44px;user-select:text}
 textarea{font:inherit;color:inherit;border:0;background:none;margin:0;outline:none;resize:none;user-select:text;caret-color:var(--focus)}
 input::selection{background:var(--blue);color:var(--black)}
 button,a{min-width:44px;min-height:44px;padding:0 12px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;
  gap:6px;font-weight:500;border-radius:var(--r-l);text-decoration:none;transition:transform 140ms var(--curve),opacity 140ms var(--curve)}
 button:disabled{opacity:.5;cursor:default}
 button:not(:disabled):hover,a:hover,.cb-on{background-color:var(--chip)}
 button:active:not(:disabled),a:active{transform:scale(.95);opacity:.85;transition-duration:90ms}
 :is(button,input,a):focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
 .cb-grow{flex:1}
 svg,.cb-tool,.cb-play{flex:none}
 .cb-tool,.cb-play{padding:0;width:44px}
 .cut{display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
 .cb-line,.cb-head,.cb-tools,.cb-transport,.cb-strip,.cb-tabs{display:flex;align-items:center;flex:none}
 h2,h3{margin:0;font-size:var(--f-title);font-weight:600;letter-spacing:-.02em}
 .cb-live{flex:none;position:relative;width:8px;height:8px;border-radius:50%;background:var(--focus)}
 .cb-live::after{content:'';position:absolute;inset:0;border-radius:50%;background:inherit;animation:cb-ping 2s var(--curve) infinite}
 .cb-print{width:100%;aspect-ratio:16/9;border-radius:var(--r-xl);display:grid;place-items:center;overflow:hidden}
 .cb-print{position:relative;background:var(--tray);color:var(--sub);container-type:inline-size}
 .cb-print strong,.cb-blank strong{letter-spacing:-.04em;font-weight:700;font-size:var(--f-lead);line-height:1.1;
  text-align:center;overflow-wrap:anywhere;max-width:86%;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
 .cb-print img,.cb-cell img,.cb-frame video,.cb-ink,.cb-stop,.cb-split{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
 .cb-pop,.cb-bind,.cb-error{position:absolute;z-index:5;background:var(--panel);color:var(--ink);padding:6px;border-radius:var(--r-xl);
  box-shadow:var(--shadow);animation:cb-arrive 180ms var(--curve)}
 .cb-bind>button{width:100%;justify-content:flex-start}
 .cb-error{top:12px;left:12px;display:flex;align-items:center;gap:8px;color:var(--dsw-alias-state-error-secondary)}
 .cb-room{display:flex;width:100%;height:100%;min-height:0}
 .cb-board,.cb-chat,.cb-view{display:flex;flex-direction:column;min-height:0;height:100%;position:relative}
 .cb-board{flex:1;container-type:inline-size;padding:12px}
 .cb-chat{width:clamp(320px,31%,440px);flex:none;border-left:1px solid var(--edge);overflow:hidden}
 /* The stage: one dark block whatever the host's theme. Its own steps (well, stage, raised, raised hover) and words. */
 /* The film and an empty new film sit on the same dark stage. */
 .cb-view{
  --stage:light-dark(#161618,#0B0B0D);--well:light-dark(#0D0D0F,#050506);--raise:light-dark(#26262B,#212125);
  --raise-2:light-dark(#323238,#2D2D32);--hair:rgba(255,255,255,.09);--ink:#F2F2F0;--sub:#AEAEB4;--dim:#808087;
  --paper:var(--stage);--panel:var(--raise);--chip:var(--raise-2);--tray:var(--well);--edge:var(--hair);
  --tint:color-mix(in srgb,var(--accent) 28%,transparent);--blue:color-mix(in oklab,var(--accent) 38%,var(--white));
  --focus:color-mix(in oklab,var(--accent) 55%,var(--white));--shadow:0 0 0 1px var(--hair),0 8px 20px rgba(0,0,0,.45);
  /* The stage is dark under both host themes, so the director's yellow is one colour on it. */
  --lamp:#FFB71B;
  border-radius:var(--r-xl);background:var(--stage);color:var(--ink);box-shadow:inset 0 0 0 1px light-dark(transparent,rgba(255,255,255,.07))
 }
 .cb-view{
  display:grid;grid-template-rows:64px minmax(0,1fr) auto;outline:0;overflow:hidden
 }
 .cb-stranded{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin:0 0 16px;padding:12px 16px;border-radius:var(--r-l);
  background:var(--raise);font-size:var(--f-text);line-height:20px;color:var(--ink)}
 .cb-strandednames{color:var(--dim);font-size:var(--f-small)}
 .cb-takenrow{opacity:.45}
 .cb-takeninfo{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0;text-align:left}
 .cb-taken{font-size:var(--f-small);color:var(--dim)}
 /* A new film before the first cut: the same stage, empty: a frame with corner marks and a leader, an empty track, the
    controls there but dimmed and off. */
 .cb-void .cb-screen{container-type:size}
 .cb-empty{position:relative;align-self:center;width:min(100%,calc((100cqh - 16px) * 16 / 9));aspect-ratio:16/9;box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-empty svg{position:absolute;inset:0;width:100%;height:100%;color:var(--raise-2)}
 .cb-corner{position:absolute;width:24px;height:24px;border:0 solid var(--dim)}
 .cb-corner:nth-child(1){left:12px;top:12px;border-width:2px 0 0 2px}
 .cb-corner:nth-child(2){right:12px;top:12px;border-width:2px 2px 0 0}
 .cb-corner:nth-child(3){left:12px;bottom:12px;border-width:0 0 2px 2px}
 .cb-corner:nth-child(4){right:12px;bottom:12px;border-width:0 2px 2px 0}
 .cb-void :is(.cb-tools .cb-group,.cb-deck,.cb-util){opacity:.4}
 .cb-void .cb-clock,.cb-void .cb-total{color:var(--dim)}
 .cb-void .cb-reel{position:relative;width:100%;border-radius:var(--r-s);box-shadow:inset 0 0 0 1px var(--raise-2)}
 .cb-void .cb-head .cb-lamp{display:grid;place-items:center;color:var(--sub)}
 .cb-view .cb-on{background-color:var(--tint);color:var(--blue)}
 .cb-view .cb-on svg{color:var(--blue)}
 .cb-screen{display:flex;flex-direction:column;justify-content:center;min-height:0}
 /* The main screen is two parts. The picture stands in the middle of all the room there is; what he presses is one block
     at the foot: tools, strip, transport, 8 / 16 / 8 apart. The rows keep their height whatever they say, and the picked
     shot's own tools float over the empty band above them, so the picture never moves. */
  .cb-stage{margin-block:auto}
  .cb-under{flex:none;position:relative;display:flex;flex-direction:column;min-width:0;padding-top:8px;row-gap:8px}
  .cb-under>.cb-tools.cb-pick-row{position:absolute;z-index:3;grid-area:auto;left:0;right:0;bottom:100%;min-height:44px;padding-top:0}
  @container (width >= 680px){
   .cb-under{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center}
   .cb-under>.cb-tools{grid-column:1;grid-row:1}
   .cb-under>.cb-turn-row{grid-column:2;grid-row:1;justify-content:flex-end;padding:0 16px 0 0}
   .cb-under>.cb-turn-row .cb-turn-list{left:auto;right:12px}
  }
  .cb-desk{display:flex;flex-direction:column;padding:0 16px 8px}
 .cb-group{display:flex;align-items:center;flex:none;padding:0 3px;border-radius:var(--r-full);background:var(--raise)}
 .cb-group:empty{display:none}
 .cb-group button{border-radius:var(--r-full);padding:0 15px 0 11px;gap:7px;font-size:var(--f-text);color:var(--ink)}
 .cb-group svg{color:var(--sub)}
 .cb-tabs,.wide .cb-chat{display:none}
 .cb-bind-btn{position:absolute;right:12px;bottom:12px;background:var(--panel)}
 /* Up in the head of the stage, left of the lamp: never over the transport. */
 .cb-board>.cb-bind-btn{z-index:3;top:22px;right:84px;bottom:auto;height:44px;padding:0 14px;border:4px solid transparent;border-radius:var(--r-full);
   background:var(--chip) padding-box;color:var(--ink);font-weight:600}
 .cb-bind{inset:10%;overflow:auto}
 .cb-bind-empty{color:var(--sub);padding:12px}
 .cb-blank{flex:1;display:grid;place-items:center;background:var(--tray);border-radius:var(--r-xl);container-type:inline-size}
 .cb-blank strong{font-size:var(--f-title)}
 .cb-head{height:64px;gap:12px;padding:0 10px 0 20px;font-size:var(--f-text)}
 .cb-head>.cb-tool:first-child{margin-left:-12px;border-radius:50%}
 .cb-head>.cut{flex:0 1 auto;font-size:var(--f-title);line-height:28px;font-weight:600;letter-spacing:.02em}
 /* 44 to hit, 34 to see: the transparent border is part of the button, the colour stops at it. */
 .cb-version{flex:none;gap:9px;padding:0 9px 0 5px;border:5px solid transparent;background-clip:padding-box;border-radius:var(--r-xl);
  background-color:var(--raise);color:var(--sub);font-size:var(--f-small);font-variant-numeric:tabular-nums}
 .cb-version:not(:disabled):hover,.cb-version.cb-on{background-color:var(--raise-2);color:var(--ink)}
 .cb-version .cb-print{flex:none;width:36px;height:20px;aspect-ratio:auto;border-radius:var(--r-s);background:var(--well);box-shadow:0 0 0 1px rgba(0,0,0,.5)}
 .cb-version .cb-print strong{display:none}
 .cb-version svg{width:14px;height:14px;color:var(--dim)}
 /* lamp */
 :scope{--lamp:light-dark(#FFB71B,#F6BD4C)}
 .cb-lampbox{display:contents}
 .cb-lamp{position:relative;flex:none;padding:0;width:50px;height:50px}
 .cb-view .cb-lamp.cb-on{background-color:var(--raise);color:var(--ink)}
 .cb-view .cb-lamp{color:var(--ink)}
 .cb-bulb{overflow:visible}
 .cb-view .cb-lamp .cb-bulb{width:32px;height:32px}
 .cb-bulb.lit{animation:cb-lit 180ms var(--curve)}
 .cb-bulb.lit .cb-glass{fill:var(--lamp)}
 .cb-rays{stroke:var(--lamp);transform-box:view-box;transform-origin:12px 9px;animation:cb-rays 180ms var(--curve)}
 .cb-shine{stroke:var(--white);stroke-width:1.5;animation:cb-shine 180ms var(--curve)}
 .cb-lampcount{position:absolute;left:28px;top:-1px;min-width:16px;height:16px;padding:0 4px;border-radius:var(--r-m);
  background:var(--lamp);color:var(--black);font:700 var(--f-small)/16px system-ui;text-align:center;font-variant-numeric:tabular-nums;
  box-shadow:0 0 0 2px var(--paper);animation:cb-arrive 200ms var(--curve)}
 .cb-view .cb-lampcount{left:30px;top:3px;min-width:20px;height:20px;padding:0 5px;border-radius:var(--r-s);font:800 var(--f-small)/20px system-ui}
 .cb-lampcount.nod{background:var(--pink)}
 .cb-lamp:hover .cb-lampcount,.cb-lamp.cb-on .cb-lampcount{box-shadow:0 0 0 2px var(--chip)}
 .cb-pics,.cb-picks{display:flex;gap:4px;margin-top:24px}
 .cb-picks{flex-wrap:wrap;gap:4px}
 .cb-pics figure{flex:1;margin:0}
 .cb-pics img,.cb-pick img,.cb-pics video,.cb-pick video{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:var(--r-m);background:var(--black)}
 .cb-pics figcaption{margin:4px 2px 0;font-size:var(--f-small);line-height:1.3;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .cb-pics figure+figure figcaption{color:var(--ink);font-weight:600}
 .cb-pick{flex:1 1 40%;flex-direction:column;align-items:stretch;gap:4px;padding:3px 3px 4px}
 .cb-pick:disabled{opacity:1}
 .cb-picked{background-color:var(--chip);box-shadow:inset 0 0 0 2px var(--blue)}
 .cb-pickname{display:flex;align-items:center;gap:4px;font-size:var(--f-small);min-height:18px;padding:0 2px}
 .cb-star{display:flex;color:var(--lamp)}
 .cb-star svg{width:14px;height:14px;fill:currentColor}
 .cb-moves{display:flex;align-items:center;gap:4px;min-height:44px}
 .cb-moves button{flex:none}
 .cb-view .cb-pics{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
 .cb-view .cb-pics figure{position:relative}
 .cb-view .cb-pics :is(img,video){border-radius:var(--r-m);box-shadow:0 0 0 1px rgba(255,255,255,.08)}
 .cb-view [data-kind=idea] .cb-pics figure+figure :is(img,video){box-shadow:0 0 0 2px var(--lamp)}
 .cb-view .cb-pics figcaption,.cb-view .cb-pics figure+figure figcaption{position:absolute;left:8px;bottom:8px;max-width:calc(100% - 16px);margin:0;
  height:22px;padding:0 8px;border-radius:var(--r-s);background:rgba(10,10,12,.72);color:var(--ink);font-size:var(--f-small);line-height:22px;font-weight:600;letter-spacing:.06em}
 .cb-also{display:block;margin-top:4px;color:var(--sub);font-size:var(--f-text);line-height:20px;font-weight:400}
 .cb-alsos{margin:0 4px 4px}
 .cb-view .cb-moves{gap:4px}
 .cb-view .cb-moves button{height:44px;border:4px solid transparent;background-clip:padding-box;border-radius:var(--r-full);padding:0 12px;
  font-size:var(--f-text);font-weight:600;color:var(--sub)}
 .cb-view .cb-moves button:not(:disabled):hover{color:var(--ink)}
 .cb-view .cb-moves .cb-primary{order:1}
 .cb-view .cb-inbox{right:10px;top:58px;width:min(calc(100% - 20px),420px);max-height:calc(100% - 70px);padding:8px;
  transform-origin:calc(100% - 25px) -6px}
 .cb-view .cb-mail{padding:2px 0}
 .cb-view .cb-mail.open{background:var(--chip);padding:4px 8px 8px}
 .cb-view .cb-mail.open .cb-pics{margin-top:4px}
 .cb-view .cb-row{gap:12px;padding:6px 8px;border-radius:var(--r-l)}
 .cb-view .cb-row img{width:80px;border-radius:var(--r-s)}
 .cb-view .cb-rowwords{font-size:var(--f-text);line-height:20px;font-weight:500}
 .cb-view .cb-inbox h4{margin:12px 8px 6px;font-size:var(--f-small);color:var(--dim)}
 .cb-view .cb-scroll{border-color:var(--hair)}
 /* One picture sits in the middle at the size two would have; it does not swell to the panel's width. */
 .cb-view .cb-pics:has(>figure:only-child){grid-template-columns:minmax(0,248px);justify-content:center}
 /* From 480 to 600 wide (the board in a 1188 window) the pictures go to 200 and stay side by side. */
 @container (480px <= width < 600px){
  .cb-view .cb-pics{grid-template-columns:repeat(auto-fit,minmax(0,200px));justify-content:center}
  .cb-view .cb-pics:has(>figure:only-child){grid-template-columns:minmax(0,200px)}
 }
 @container (width < 480px){.cb-view .cb-pics{grid-template-columns:1fr}}
 .cb-inbox{right:0;top:62px;width:min(calc(100% - 16px),360px);max-height:calc(100% - 76px);display:flex;flex-direction:column;
  transform-origin:calc(100% - 22px) -10px;animation:cb-grow 200ms var(--curve)}
 .cb-scroll{overflow:auto;min-height:0;padding-bottom:6px;border-bottom:1px solid var(--edge)}
 .cb-inbox h4{margin:10px 10px 4px;font-size:var(--f-small);font-weight:500;color:var(--sub)}
 .cb-mail.open{background:var(--tray);border-radius:var(--r-l);margin:2px 0}
 .cb-row{width:100%;justify-content:flex-start;text-align:left;gap:10px;padding:6px 10px 6px 6px;font-weight:400}
 .cb-mail.open .cb-row:hover{background-color:transparent}
 .cb-row img{flex:none;width:64px;aspect-ratio:16/9;object-fit:cover;border-radius:var(--r-s);background:var(--black)}
 .cb-rowwords{flex:1;min-width:0;font-size:var(--f-text);line-height:1.35;text-wrap:pretty;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
 .cb-mail.open .cb-rowwords{display:block;padding-left:4px}
 .cb-mark{flex:none;display:flex;align-items:center;gap:3px;font-size:var(--f-small);color:var(--sub)}
 .cb-mark svg{width:14px;height:14px}
 .cb-mark.cb-mark-wait{color:var(--lamp)}
 .cb-new{flex:none;width:8px;height:8px;margin:0 4px;border-radius:50%;background:var(--lamp)}
 .cb-mail .cb-pics,.cb-mail .cb-picks{margin:0 10px}
 .cb-mail .cb-moves{padding:4px 6px 6px}
 .cb-quiet{flex:none;width:100%;justify-content:flex-start;text-align:left;font-weight:400;margin-top:6px;padding:0 10px}
 .cb-switch{flex:none;position:relative;width:38px;height:22px;border-radius:var(--r-full);background:var(--edge)}
 .cb-switch::after{content:'';position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:var(--white);
  box-shadow:0 1px 2px rgb(0 0 0/.25);transition:transform 160ms var(--curve)}
 .cb-quiet[aria-checked=true] .cb-switch{background:var(--focus)}
 .cb-quiet[aria-checked=true] .cb-switch::after{transform:translateX(16px)}
 @container (width < 600px){.cb-inbox{top:54px}}
 .cb-stack{left:12px;top:58px;max-height:calc(100% - 70px);overflow:auto;width:min(calc(100% - 24px),384px);padding:12px}
 .cb-series{position:absolute;inset:0;z-index:50;background:var(--raise);display:flex;flex-direction:column;gap:12px;padding:12px;outline:none}
 .cb-series .cb-line{flex:none;flex-wrap:wrap;gap:8px}
 .cb-series a{color:var(--ink);padding:8px;text-underline-offset:4px}
 .cb-series-image{display:block;min-height:0;object-fit:contain;flex:1;width:100%}
 .cb-view .cb-series-open,.cb-local-pick{background:var(--raise);color:var(--ink);font-weight:600;border-radius:var(--r-full);white-space:nowrap;padding:0 16px}
 @container (width < 580px){
  .cb-under>.cb-tools:has(.cb-series-open){gap:4px;flex-wrap:wrap}
  .cb-view .cb-under>.cb-tools:has(.cb-series-open) .cb-group button{padding-inline:8px;gap:4px}
  .cb-view .cb-under>.cb-tools .cb-series-open{padding-inline:10px}
 }
 @container (width < 460px){.cb-tools:has(.cb-series-open)>.cb-group button svg{display:none}}
 .cb-local{background:var(--stage);container:sheet / inline-size;gap:8px}
 .cb-local-scroll{overflow:auto;flex:1;min-height:0;overscroll-behavior:contain}
 .cb-local-form,.cb-local-bottom{width:100%;max-width:720px;margin:0 auto;padding:0 12px}
 .cb-local-photo,.cb-local-bottom{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
 .cb-local-photo{margin:0 0 12px}
 .cb-local-photo img{width:64px;height:64px;border-radius:var(--r-l);object-fit:cover}
 .cb-local-photo input[hidden]{display:none}
 .cb-local input[hidden]{display:none}
 .cb-ref-form{font-size:var(--f-text);line-height:1.48;overflow-wrap:anywhere;padding-bottom:16px}
 .cb-ref-form>strong{display:block;font-size:var(--f-title);line-height:1.35;margin:16px 0 12px}
 .cb-ref-form textarea{display:block;width:100%;resize:vertical;background:var(--raise);color:var(--ink);padding:12px;border-radius:var(--r-l);font:inherit;font-size:var(--f-text);margin:8px 0}
 .cb-ref-full{display:contents}
 .cb-ref-compact{align-items:center;justify-content:center;background:color-mix(in srgb,var(--well) 72%,transparent)}
 .cb-ref-window{width:min(100%,440px);max-height:100%;overflow:auto;overscroll-behavior:contain;padding:8px 20px 16px;border-radius:var(--r-xl);background:var(--raise);box-shadow:var(--shadow)}
 .cb-ref-window>.cb-line{margin:0 -12px 12px;gap:0}
 .cb-ref-window>.cb-line strong{font-size:var(--f-lead);line-height:22px;flex:1;text-align:center}
 .cb-ref-window>.cb-line .cb-grow{flex:0 0 44px}
 .cb-ref-window>.cb-line .cb-grow:not(:last-child){display:none}
 .cb-reference .cb-ref-window :is(input,textarea){background:var(--raise-2);border-radius:var(--r-l);margin:0}
 .cb-ref-window :is(input,textarea)::placeholder{color:var(--sub);opacity:1}
 .cb-ref-window textarea:focus{box-shadow:inset 0 0 0 2px var(--focus)}
 .cb-ref-window>.cb-local-hint,.cb-ref-notes,.cb-ref-window>.cb-local-warning{display:block;margin:8px 0 0}
 .cb-ref-window .cb-local-bottom{padding:0;border:none;margin-top:12px}
 .cb-ref-link{position:relative}
 .cb-ref-link input:not(:only-child){padding-right:44px}
 .cb-ref-link .cb-tool{position:absolute;right:0;top:0;color:var(--sub)}
 .cb-ref-file{display:flex;align-items:center;flex-wrap:wrap;gap:0 12px;margin:12px 0 -4px}
 .cb-ref-file .cb-ref-action{padding:0 8px;margin-left:-8px;gap:8px}
 .cb-ref-file .cb-local-hint,.cb-ref-file .cut{text-align:right;color:var(--sub);flex:1 1 auto;font-size:var(--f-small)}
 .cb-ref-notes>span{display:block;margin:0}
 .cb-ref-submit{margin-top:16px;display:flex;justify-content:flex-end}
 .cb-ref-action,.cb-ref-change,.cb-ref-guide strong{color:var(--ink)}
 .cb-ref-recent{border-top:1px solid var(--hair);margin-top:16px;padding-top:12px}
 .cb-ref-recent>.cb-local-hint{display:block;margin:4px 0 8px}
 .cb-view button.cb-ref-replay{display:flex;width:100%;height:auto;min-height:64px;padding:8px 0;gap:12px;text-align:left}
 .cb-ref-replay img{width:80px;aspect-ratio:16/9;object-fit:cover;border-radius:var(--r-m);background:var(--well)}
 .cb-ref-entry{display:grid;min-width:0;flex:1;gap:4px}
 .cb-ref-entry .cb-clock{font-weight:400;color:var(--sub)}
 .cb-borrow-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,212px),1fr));gap:12px;padding:8px 0}
 .cb-borrow-shot{min-width:0}
 .cb-borrow-shot button.cb-borrow-still{display:flex;position:relative;background:var(--well);width:100%;height:auto;padding:0;border-radius:var(--r-l);overflow:hidden;cursor:zoom-in}
 .cb-borrow-still img{display:block;object-fit:contain;width:100%;height:auto;aspect-ratio:16/9;min-height:120px;max-height:320px}
 .cb-borrow-still time{position:absolute;bottom:8px;left:8px;border-radius:var(--r-s);background:#000b;color:white;padding:2px 6px;font:var(--f-small)/1.5 ui-monospace,monospace}
 .cb-borrow-check{position:absolute;right:8px;top:8px;width:24px;height:24px;display:grid;place-items:center;border-radius:50%;background:var(--blue);color:var(--stage)}
 .cb-borrow-shot.picked .cb-borrow-still:after{content:'';position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 2px var(--blue)}
 .cb-borrow-picks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin-top:4px}
 .cb-view button.cb-borrow-tag{padding:0 4px;color:var(--sub);font-size:var(--f-text);min-height:44px;background:var(--raise);border-radius:var(--r-m)}
 .cb-view button.cb-borrow-tag[aria-pressed=true]{background:var(--tint);color:var(--blue);font-weight:600;box-shadow:inset 0 0 0 1px var(--blue)}
 .cb-borrow-info{font-size:var(--f-text);line-height:1.5;max-height:24%;overflow:auto;color:var(--ink);overflow-wrap:anywhere}
 .cb-borrow-info .cb-local-hint{display:block;margin:4px 0 0;font-size:var(--f-small)}
 @container sheet (width < 460px){.cb-borrow-still img{min-height:152px}}
 .cb-reference button.cb-ref-pair{display:flex;width:100%;height:auto;padding:0;gap:4px;overflow:hidden;border-radius:var(--r-l);background:var(--well);cursor:zoom-in}
 .cb-ref-pair>span{position:relative;flex:1;min-width:0}
 .cb-ref-pair img{display:block;object-fit:contain;width:100%;height:clamp(108px,38cqi,232px)}
 .cb-ref-pair time{position:absolute;bottom:6px;left:6px;padding:2px 6px;color:white;background:#000b;border-radius:var(--r-s);font-size:var(--f-small);font-variant-numeric:tabular-nums}
 .cb-ref-inspect{display:flex;gap:6px;min-height:0;flex:1}
 .cb-ref-large{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:12px;justify-content:center}
 .cb-ref-large img{min-height:0;width:100%;height:auto;object-fit:contain}
 .cb-local-line .cb-ref-sample{align-self:flex-start;object-fit:contain;aspect-ratio:auto;margin-top:8px}
 .cb-ref-inspect+.cb-ref-observed{overflow-wrap:anywhere;max-height:20%;overflow:auto}
 .cb-ref-test{margin-bottom:8px}
 .cb-ref-meta{padding-bottom:12px}
 .cb-ref-beat{display:flex;gap:16px;align-items:flex-start;padding:16px 0;border-top:1px solid var(--hair)}
 .cb-ref-copy{min-width:0;flex:1;font-size:var(--f-text)}
 .cb-ref-copy b{font-size:var(--f-lead)}
 .cb-ref-observed,.cb-ref-guide{color:var(--sub);margin:8px 0;font-size:var(--f-text);white-space:normal}
 .cb-ref-change,.cb-ref-guide .cb-line{margin-top:8px}
 .cb-series button.cb-ref-shot{border-radius:var(--r-l);overflow:hidden;width:min(28%,132px);height:auto;padding:0;min-width:0;flex:none;background:var(--raise)}
 .cb-ref-shot img{display:block;width:100%;max-height:220px;object-fit:contain}
 .cb-ref-guide .cb-line img{width:48px;height:48px;object-fit:contain;border-radius:var(--r-m)}
 .cb-ref-form summary{cursor:pointer;padding:12px 0;margin:0}
 .cb-ref-form summary{font-size:var(--f-text);color:var(--ink);min-height:44px}
 .cb-ref-copy summary{width:fit-content;margin-bottom:-8px}
 .cb-ref-all{display:flex;gap:8px;flex-wrap:wrap}
 .cb-reference .cb-local-bottom{overflow-wrap:anywhere}
 @container sheet (max-width:430px){.cb-ref-beat{gap:8px}.cb-reference .cb-local-bottom{gap:4px}.cb-reference .cb-ref-action{padding:0 4px}}
 .cb-local-line{display:flex;align-items:center;gap:20px;border-top:1px solid var(--hair);padding:12px 0 16px}
 .cb-local-line img{width:min(28%,160px);border-radius:var(--r-l);aspect-ratio:4/5}
 .cb-local-fields{flex:1}
 .cb-local-lock{margin-left:auto;color:var(--sub)}
 .cb-local-lock[aria-pressed=true]{color:var(--blue)}
 .cb-local label{display:block;color:var(--sub);font-size:var(--f-small);margin:0 0 8px}
 .cb-local input{display:block;margin-top:4px;width:100%;padding:0 12px;border-radius:var(--r-m);color:var(--ink);background:var(--raise);font-size:var(--f-text)}
 .cb-local input:focus{box-shadow:inset 0 0 0 2px var(--blue)}
 .cb-local input:disabled{color:var(--dim)}
 .cb-local-hint,.cb-local-warning{font-size:var(--f-small);line-height:20px;color:var(--sub);flex:1 1 140px}
 .cb-local-warning{color:#FF5266;margin-left:4px}
 .cb-local-bottom{padding-top:8px;border-top:1px solid var(--hair)}
 @container sheet (max-width:430px){.cb-local-line{gap:8px;align-items:start}.cb-local-line img{width:64px;margin-top:12px}.cb-local-form,.cb-local-bottom{padding:0 4px}}
 .cb-versionrow{width:100%;gap:12px;padding:8px;text-align:left}
 .cb-versionrow .cb-print{flex:none;width:32%;border-radius:var(--r-m)}
 .cb-copy{font-size:var(--f-small);flex:1;overflow-wrap:anywhere;color:var(--sub)}
 .cb-copy b{display:block;color:var(--ink)}
 .cb-stage{flex:0 1 auto;align-self:center;height:calc(100cqw / var(--ar));aspect-ratio:var(--ar);max-width:100%;min-height:0;
  container-type:size;position:relative;display:grid;grid-template:100% / 100%;place-items:center;overflow:hidden;color:var(--white)}
 .cb-frame{position:relative;grid-area:1/1;width:min(100%,100cqh * var(--ar));aspect-ratio:var(--ar);max-height:100%;overflow:hidden;
  background:var(--well)}
 .cb-frame video{object-fit:contain}
 .cb-ink{cursor:crosshair;touch-action:none}
 .cb-ink .cb-stroke{transform-box:fill-box;transform-origin:center;animation:cb-land 260ms cubic-bezier(.34,1.56,.64,1)}
 .cb-sparks line{opacity:0;animation:cb-spark 520ms cubic-bezier(.25,.7,.35,1)}
 .cb-left{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
 .cb-said{position:absolute;translate:-50% 0;max-width:min(60%,360px);background:var(--black);color:var(--white);padding:6px 12px;
  border-radius:var(--r-m);font-size:var(--f-text);overflow-wrap:anywhere;pointer-events:none;animation:cb-arrive 180ms var(--curve)}
 .cb-write{position:absolute;z-index:4;translate:-50% 0;width:min(460px,calc(100% - 16px));display:flex;flex-wrap:wrap;align-items:flex-end;
  gap:4px;padding:6px;border-radius:var(--r-xl);background:var(--panel);color:var(--ink);box-shadow:var(--shadow);animation:cb-arrive 180ms var(--curve)}
 .cb-write textarea{flex:1 1 150px;min-height:44px;max-height:120px;padding:11px 12px;border-radius:var(--r-l);background:var(--tray);font-size:var(--f-text);line-height:1.45;overflow:auto}
 .cb-write .cb-phrase{flex:none;padding:0 10px;font-size:var(--f-small);white-space:nowrap}
 /* On the stage the card under a circle: a raised layer, a well-coloured field with the pen's caret, the check at its end,
    the phrases as chips under it. */
 .cb-view .cb-write{width:min(312px,calc(100% - 16px));display:block;padding:10px;border-radius:var(--r-l);background:var(--raise);
  box-shadow:0 0 0 1px var(--hair),0 8px 20px rgba(0,0,0,.45);animation:cb-pop 200ms cubic-bezier(.34,1.56,.64,1)}
 .cb-view .cb-write[data-place="0"]::before{content:'';position:absolute;top:-6px;left:calc(50% - 6px);width:12px;height:12px;background:var(--raise);
  transform:rotate(45deg);border-radius:2px 0 0 0;box-shadow:-1px -1px 0 0 var(--hair)}
 .cb-view .cb-field{position:relative;display:flex;align-items:center;gap:2px;padding-right:2px;border-radius:var(--r-m);background:var(--well);
  box-shadow:inset 0 0 0 1px var(--hair)}
 .cb-view .cb-write textarea{flex:1;min-width:0;min-height:44px;padding:12px 4px 12px 12px;background:none;border-radius:var(--r-m);color:var(--ink);
  font-size:var(--f-text);line-height:20px;font-weight:500;caret-color:#FF4F3A;resize:none}
 .cb-view .cb-keep{flex:none;width:44px;height:44px;padding:0;border:7px solid transparent;background-clip:padding-box!important;border-radius:50%;
  background-color:var(--raise-2);color:var(--dim)}
 .cb-view .cb-keep:disabled{opacity:1}
 .cb-view .cb-keep.on{background-color:var(--ink);color:var(--stage)}
 .cb-view .cb-keep svg{width:16px;height:16px}
 .cb-view .cb-phrases{display:flex;align-items:center;gap:6px;margin-top:4px}
 .cb-view .cb-write .cb-phrase{height:44px;padding:0 13px;border:7px solid transparent;margin:0 -7px;background-clip:padding-box!important;border-radius:var(--r-full);
  background-color:var(--raise-2);color:var(--ink);font-size:var(--f-small);font-weight:500}
 .cb-view .cb-write .cb-phrase:first-child{margin-left:-7px}
 .cb-view .cb-phrases>.cb-tool{color:var(--dim);margin-right:-6px}
 .cb-view .cb-said{background:rgba(10,10,12,.82);color:var(--ink);font-size:var(--f-text);line-height:20px;font-weight:500;border-radius:var(--r-m)}
 .cb-view .cb-side{top:10px;left:10px;height:22px;padding:0 8px;border-radius:var(--r-s);background:rgba(10,10,12,.72);color:var(--sub);
  font-size:var(--f-small);line-height:22px;font-weight:600;letter-spacing:.06em}
 .cb-view .cb-side.after{left:auto;right:10px;color:var(--ink)}
 .cb-view .cb-divider{background:var(--ink);box-shadow:0 0 0 1px rgba(0,0,0,.3)}
 .cb-view .cb-divider svg{width:36px;height:36px;padding:9px;background:var(--ink);color:var(--stage);box-shadow:0 2px 8px rgba(0,0,0,.45)}
 .cb-view .cb-undo{background-color:var(--raise)}
 .cb-pen.cb-on svg{color:#FF4F3A}
 .cb-saids{position:absolute;inset:0;pointer-events:none}
 .cb-said.then{display:flex;align-items:center;gap:8px;padding:6px 12px 6px 6px}
 .cb-said.then img{width:112px;aspect-ratio:16/9;object-fit:cover;border-radius:var(--r-s);flex:none}
 .cb-side{position:absolute;left:12px;top:12px;background:var(--black);color:var(--white);padding:6px 12px;
  border-radius:var(--r-m);font-size:var(--f-small);pointer-events:none}
 .cb-side.after{left:auto;right:12px}
 .cb-say{position:absolute;left:12px;bottom:12px;max-width:min(calc(100% - 24px),420px);padding:8px 14px;border-radius:var(--r-xl) var(--r-xl) var(--r-xl) var(--r-s);
  background:var(--white);color:var(--black);box-shadow:var(--shadow);font-size:var(--f-text);line-height:1.45;overflow-wrap:anywhere;pointer-events:none;
  animation:cb-arrive 180ms var(--curve)}
 .cb-divider{position:absolute;top:0;bottom:0;width:2px;transform:translateX(-50%);background:var(--white);
  box-shadow:0 0 0 1px color-mix(in oklab,var(--black) 20%,transparent);display:flex;justify-content:center;align-items:center}
 .cb-divider svg{background:var(--white);color:var(--black);border-radius:50%;width:38px;height:38px;padding:6px;box-shadow:var(--shadow)}
 .cb-split{opacity:0;cursor:ew-resize;touch-action:none}
 .cb-veil{position:absolute;inset:0;background:var(--black);opacity:0;pointer-events:none;transition:opacity 180ms var(--curve)}
 .cb-veil.on{opacity:.3}
 .cb-stop,.cb-stop:hover{background:none!important;transform:none!important}
 .cb-tools{min-height:44px;gap:8px;padding:0 16px;font-size:var(--f-text)}
 .cb-tools button{flex:none}
 .cb-tools>.cut{color:var(--sub);text-align:right}
 /* One look for the thing to press next, everywhere on the page: solid ink with the ground's colour for its words. Blue
    says only "this one is on / chosen"; it is never a button's fill. */
 .cb-primary,.cb-primary:hover{height:44px!important;min-width:90px!important;padding:0 20px!important;border:0!important;border-radius:var(--r-full)!important;
   background:var(--ink)!important;color:var(--paper)!important;font-size:var(--f-text)!important;font-weight:600!important}
  .cb-primary:not(:disabled):hover{background:color-mix(in oklab,var(--ink) 88%,var(--paper))!important}
  .cb-primary:disabled{background:var(--chip)!important;color:var(--sub)!important;opacity:1}
 .cb-transport{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;min-height:52px;margin-top:4px}
 .cb-clock{justify-self:start;font-size:var(--f-text);font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--ink)}
 .cb-transport>.cb-clock{max-width:100%;overflow:hidden;text-overflow:ellipsis}
 .cb-total{color:var(--dim)}
 .cb-clock-shot{margin-left:8px;color:var(--sub)}
 .cb-deck,.cb-util{display:flex;align-items:center;border-radius:var(--r-full);background:var(--raise)}
 .cb-deck{gap:4px;padding:2px 4px}
 .cb-util{justify-self:end}
 .cb-deck .cb-tool,.cb-util .cb-tool{border-radius:50%;color:var(--sub)}
 .cb-deck .cb-tool:not(:disabled):hover,.cb-util .cb-tool:not(:disabled):hover{color:var(--ink)}
 .cb-play,.cb-play:not(:disabled):hover{width:48px;height:48px;border-radius:50%;background-color:var(--ink);color:var(--stage);box-shadow:0 1px 3px rgba(0,0,0,.4)}
 .cb-play svg{width:22px;height:22px}
 /* The row under the strip rests as the clock and play. The two shot steps, the sound and 放大 come up while the pointer is
    over the picture, the strip or this row, or the keyboard is in it. Their places are kept, so nothing moves. Sound off
    and 缩小 always show: one says why he hears nothing, the other is the way back. */
 @media (hover:hover){
  .cb-deck,.cb-util,.cb-transport .cb-tool{transition:opacity 120ms ease,background-color 120ms ease}
  .cb-view:not(:has(:is(.cb-stage,.cb-desk):hover,.cb-transport :focus-visible)) :is(.cb-deck,.cb-util){background-color:transparent}
  .cb-view:not(:has(:is(.cb-stage,.cb-desk):hover,.cb-transport :focus-visible)) .cb-transport .cb-tool:not([data-on],[aria-pressed=true]){opacity:0}
 }
 .cb-tick{position:absolute;z-index:4;top:0;left:var(--at);width:44px;margin:-22px 0 0 -22px;padding:0;border-radius:50%;
  touch-action:none;animation:cb-arrive 200ms var(--curve)}
 .cb-tick,.cb-tick:hover{background:none!important}
 .cb-tick i{width:18px;height:18px;border:2.5px solid #FF4F3A;border-radius:50%;background:var(--stage);box-shadow:0 0 0 2px var(--stage);
  transition:transform 140ms var(--curve)}
 .cb-tick:is(:hover,:focus-visible) i{transform:scale(1.2)}
 .cb-peek{position:absolute;z-index:6;bottom:calc(100% + 16px);left:clamp(118px,var(--at),calc(100% - 118px));
  translate:-50% 0;width:236px;display:flex;flex-direction:column;gap:8px;padding:8px;border-radius:var(--r-l);background:var(--raise);
  color:var(--ink);box-shadow:var(--shadow);pointer-events:none;animation:cb-arrive 140ms var(--curve)}
 .cb-pic{position:relative;aspect-ratio:var(--ar);border-radius:var(--r-m);overflow:hidden;background:var(--black)}
 .cb-pic>*{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
 .cb-peek span{font-size:var(--f-text);line-height:20px;font-weight:500;padding:0 3px 2px;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;
  -webkit-line-clamp:3;overflow:hidden}
 .cb-undo{flex:none;position:relative;overflow:hidden;padding:0 16px 0 12px;border-radius:var(--r-full);background:var(--chip);animation:cb-arrive 180ms var(--curve)}
 .cb-undo::after{content:'';position:absolute;left:16px;right:16px;bottom:8px;height:2px;border-radius:1px;background:var(--sub);opacity:.45;
  transform-origin:left;animation:cb-life 5s linear forwards}
 .cb-undo.held::after{animation-play-state:paused}
 .cb-note{gap:6px}
 .cb-note img{width:80px;border-radius:var(--r-m)}
 .cb-note button{flex:none}
 .cb-divider svg{animation:cb-arrive 180ms var(--curve)}
 .cb-frame:has(.cb-split:focus-visible) .cb-divider svg{outline:3px solid var(--blue)}

 /* The filmstrip is the timeline. */
 .cb-strip{display:block;flex:none;position:relative;padding-top:16px}
 .cb-film{position:relative;height:clamp(76px,calc(16vh - 27px),120px);cursor:pointer;touch-action:none}
 /* A film that is not wide is as tall as the room allows, and so is any film with both sides folded: there the strip gives
     its height to the picture. */
  .cb-view:is(.cb-tall,.cb-big) .cb-film{height:clamp(56px,8vh,72px)}
  .cb-film.off{cursor:default}
 /* A cell's body can be pulled sideways to scrub, like the grip on the playhead: the horizontal drag cursor says so
    (and the grabbing cursor takes over while a cell is up). */
 .cb-cell{cursor:ew-resize}
 .cb-film.off .cb-cell{cursor:default}
 .cb-film:has(.cb-cut-lift) .cb-cell{cursor:grabbing}
 .many .cb-film{overflow-x:clip}
 .cb-reel{position:absolute;left:0;top:0;height:100%}
 .cb-cell{position:absolute;top:0;height:100%;border-radius:var(--r-s);overflow:hidden;background:var(--raise)}
 .cb-cell img{filter:saturate(.85);pointer-events:none}
 /* Dimming is a veil, so only its opacity moves: .3 of the stage's black is brightness(.7), .1 is .9. */
 .cb-cell::before{content:'';position:absolute;inset:0;z-index:1;background:var(--black);opacity:.3;transition:opacity 240ms var(--curve);pointer-events:none}
 .cb-cell.hov::before{opacity:.1}
 .cb-cell.cur::before{opacity:0}
 .cb-cell.cur img{filter:none}
 .cb-cell.cur::after,.cb-cell.lit::after{content:'';position:absolute;inset:0;z-index:2;border-radius:inherit;box-shadow:inset 0 0 0 2px var(--accent)}
 .cb-cell.lit::after{box-shadow:inset 0 0 0 2px var(--lamp)}
 .cb-idea{position:absolute;z-index:3;top:-7px;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:var(--lamp);
  box-shadow:0 0 0 2.5px var(--stage);pointer-events:none}
 .cb-playhead{position:absolute;z-index:5;top:-8px;bottom:-8px;width:3px;margin-left:-1.5px;border-radius:2px;background:var(--ink);
  box-shadow:0 0 0 1px rgba(0,0,0,.6);pointer-events:none}
 .cb-skim{position:absolute;z-index:5;top:0;bottom:0;width:1px;background:rgba(255,255,255,.75);pointer-events:none}
 .cb-cap{position:relative;height:20px;margin-top:8px}
 .cb-cap span{position:absolute;top:0;translate:-50% 0;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  font-size:var(--f-small);line-height:20px;font-weight:500;color:var(--ink)}
 .glancing :is(.cb-left,.cb-saids,.cb-say){opacity:0}
 .cb-over{position:relative;height:44px;margin-bottom:12px;cursor:pointer;touch-action:none}
 .cb-seg{position:absolute;bottom:0;height:8px;background:var(--raise) center/100% 100% no-repeat;pointer-events:none}
 .cb-win{position:absolute;bottom:-3px;height:14px;box-sizing:border-box;border:2px solid var(--ink);border-radius:var(--r-s);pointer-events:none}
 .cb-oring{position:absolute;bottom:3.5px;width:9px;height:9px;margin-left:-4.5px;box-sizing:border-box;border:1.5px solid #FF4F3A;border-radius:50%;
  background:var(--stage);pointer-events:none}
 .cb-odot{position:absolute;bottom:4.5px;width:7px;height:7px;margin-left:-3.5px;border-radius:50%;background:var(--lamp);
  box-shadow:0 0 0 1.5px var(--stage);pointer-events:none}
 @container cb-shell (width < 768px){
  .cb-room.split{flex-direction:column}
  .split .cb-tabs{display:flex;gap:4px;padding:4px 8px}
  .split:not(.talking) .cb-chat,.split.talking .cb-board,.split .cb-head>.cb-tool:first-child{display:none}
  .split.talking .cb-chat{width:100%;height:auto;flex:1;border:0}
 }
 @container (width < 600px){
  .cb-transport{flex-wrap:wrap}
  .cb-clock{margin-right:auto}
  .cb-strip{gap:0}
 }
 /* Down to 480 the head and the tools are whole; under it they close up. */
 @container (width < 480px){
  .cb-head{height:52px;gap:0}
  .cb-head>.cut{flex:1;font-size:var(--f-text)}
  .cb-head button,.cb-tools button{padding:0 8px}
 }
 @container (width < 390px){
  .cb-board{padding:8px}
  .cb-clock{font-size:var(--f-small)}
  .cb-tools>.cut{font-size:var(--f-small)}
  .cb-write .cb-phrase{padding:0 6px}
 }
 /* 没成功: one notice for every failed step. It is never in the head: in the viewer (and the board around it) it
    floats just above the desk, centred over the tools row / the empty band below it; on the story board and the cast
    sheet it sits in the middle of the row that speaks; in the films rail and the 找导演 sheet it is an ordinary row
    that takes its own space. The film switch, the title and every button stay clear. */
 .cb-view>.cb-desk{anchor-name:--cb-toast-desk}
 .cb-notice{position:absolute;z-index:3;left:50%;display:flex;align-items:center;gap:8px;padding:4px 4px 4px 14px;border-radius:var(--r-full);
  background:var(--panel);color:var(--dsw-alias-state-error-secondary);font-size:var(--f-text);line-height:22px;font-weight:500;
  box-shadow:var(--shadow);animation:cb-arrive 180ms var(--curve);max-width:calc(100% - 16px)}
 .cb-notice.cb-notice-again{animation:cb-toast-nudge 340ms var(--curve)}
 .cb-notice-text{white-space:nowrap}
 .cb-notice>.cb-notice-x{flex:none;width:44px;height:44px;min-width:44px;padding:0;border-radius:50%;color:var(--sub)}
 .cb-notice>.cb-notice-x:hover{color:var(--ink)}
 .cb-notice>.cb-notice-act{flex:none;height:44px;padding:0 14px;border:5px solid transparent;background-clip:padding-box!important;border-radius:var(--r-full);
  background-color:var(--chip);color:var(--ink);font-size:var(--f-text);font-weight:600}
 .cb-view>.cb-notice,.cb-board>.cb-notice{top:anchor(--cb-toast-desk top,50%);translate:-50% calc(-100% - 6px)}
 .cb-story>.cb-notice{top:2px;translate:-50% 0}
 .cb-cards-panel>.cb-notice{top:6px;translate:-50% 0}
 .cb-rail-slab>.cb-notice,.cb-bind>.cb-notice{position:static;flex:none;align-self:stretch;translate:none;margin:6px 8px 8px;max-width:none}
 .cb-bind>.cb-notice{margin:6px 0 8px}
 /* A cell shaken loose pops up: a short kick of lift, scale and shadow over the lifted look (42-cut.js) before it
    settles into it. The reduced-motion rule below turns the animation off; the cell still lifts. */
 @keyframes cb-cut-pop{0%{translate:0 0;scale:1;box-shadow:0 0 0 rgba(0,0,0,0)}
  45%{translate:0 -5px;scale:1.12;box-shadow:0 16px 32px rgba(0,0,0,.58)}
  100%{translate:0 0;scale:1;box-shadow:0 10px 24px rgba(0,0,0,.5)}}
 .cb-cell.cb-cut-lift.cb-cut-pop{animation:cb-cut-pop 200ms var(--curve)}
 /* Less motion stops animations and transitions only: a transform that places something (the strip scrolled to the far end,
    the drawer put away, a shot held while dragged) is where it is, not how it moves. */
 @media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
 @media(prefers-reduced-motion:reduce){.cb-live::after,.cb-undo::after{display:none}}
 @media(prefers-reduced-motion:reduce){.cb-ink .cb-stroke{animation:none}.cb-sparks{display:none}}
}
`
    // ------------------------------------------------------------------ the head: who gives way, decided here
    // The head over the picture holds, left to right: the films switch, the title, the version, 故事, the cast stack,
    // 看新版 | his cut (我的 | 导演, undo, 留下), the lamp, the director's switch (or 找导演). Each feature brought its
    // own narrow rules with its own widths; together they still pushed the lamp off the board. The order is decided here:
    //   always in the head and pressable: the films switch, the lamp, the director's switch / 找导演, 留下;
    //   the title keeps at least four characters (a longer one ends in …);
    //   the rest give way one step at a time, by the head's own width (container cb-head; the head's own gap and padding
    //   by the board's, which is the same width):
    //   1 the version shows no time (its menu has it)
    //   2 故事 keeps only its icon, 加入 / 已加入 only its word (it changes what will be sent: a lone check read as
    //     「done」, the wrong way round), the cast stack one picture and how many
    //   3 the head closes up (gaps 8, padding 14 / 6), the cast stack one picture, 我的 | 导演 tighter
    //   4 the title 22 → 16
    //   5 the version is its picture only
    //   6 in 我的 the version steps aside (he is laying out his cut; his cut is kept per version, nothing is lost, and the
    //     version is back the moment he goes to 导演); out of 我的, 故事 and the cast stack step aside instead
    //   7 故事 and the cast stack step aside in 我的 too. They stay while open or while the stack waits on him (yellow
    //     dot): they are those features' only way in.
    //   8 the cast stack is its picture only; gaps 6
    //   9 undo steps aside
    // Only a head with his cut in it gets past step 5 on a board 480 wide.
    // A step comes in when what the head needs with the steps before it is more than it has. What it needs is summed from
    // HEAD_W, per kind of head: with his cut or not, with the director's switch (or 找导演) at the end or not; so a light
    // head is not folded for a heavy one's sake. Widths are the Chinese ones, measured at 1440; a long title counts as four
    // characters and an ellipsis, a short one (70-viewer marks which) as four characters. Story and cast are counted only on a film that has either. Older narrow rules in 25-cards, 35-story, 42-cut,
    // 32-split and 80-css still fire at their own widths; they only ever hide more, never less, so the head fits by this
    // table alone.
    const HEAD_GAP=[12,12,12,8,8,8,8,8,6,6],HEAD_PAD=[30,30,30,20,20,20,20,20,20,20]
    // Width at steps 0–9 (a shorter list keeps its last value); 0 = not shown. rail is 44 less its −12 margin. Step 6 is
    // counted as in 我的 (the version, the smaller saving).
    // (UX-PLAN-1220) The version reads 「第 3 版 · 今天 09:52」, 设定 and 导演 carry their words: wider at step 0, so on the
    // usual three columns (a board of 772) the head stands at step 1: every entry still has its word, only the time and
    // 「N 项待选」 (its yellow dot stays) are folded. Every control keeps a tip and a name for a reader at every step.
    const HEAD_W={rail:[32],title:[112,112,112,112,92],version:[236,130,130,121,121,56,0],story:[84,84,44,44,44,44,44,0],cast:[204,90,90,90,90,90,90,90,44],
      grow:[0],lamp:[96,96,96,50]}
    const HEAD_CUT={sw:[119,119,119,95],undo:[44,44,44,44,44,44,44,44,44,0],keep:[84,84,66]}
    // A title of four characters or less (.cb-head-mid without .cb-head-long) needs only itself, not four and an ellipsis.
    const HEAD_SHORT=[92,92,92,92,76]
    const headAt=(list,k)=>list[Math.min(k,list.length-1)]
    function headNeed(k,cut,end,long,more=1){
      const parts={...HEAD_W,title:long?HEAD_W.title:HEAD_SHORT,...(cut?HEAD_CUT:{}),...(end?{end:[end]}:{})}
      if(!more){delete parts.story;delete parts.cast}
      let sum=0,n=0
      for(const [name,list] of Object.entries(parts)){const w=headAt(list,k);if(w>0||name==='grow'){sum+=w;n++}}
      return HEAD_PAD[k]+HEAD_GAP[k]*(n-1)+sum
    }
    // What each step does. `own` styles the head itself (asked of the board); `in` what is inside (asked of the head;
    // nested under the head, so & is the head itself).
    const HEAD_MINE='>.cb-cut-switch>button:first-child[aria-pressed=true]'
    const HEAD_ASIDE='.cb-story-entry:not(.cb-on),.cb-cards-stack:not(.cb-on):not(:has(.cb-cards-dot))'
    const HEAD_STEPS=[null,
      {in:`.cb-version>.cut{display:none} .cb-version{gap:4px}
        .cb-cards-due{display:none} .cb-cards-stack:has(.cb-cards-due) .cb-cards-dot{display:block} .cb-cards-faces img:nth-of-type(n+2){display:none}`},
      {in:`.cb-story-entry{width:44px;padding:0;gap:0;justify-content:center} .cb-story-word{display:none}
        .cb-cut-keep{padding:0 12px} .cb-cut-keep>svg{display:none}`},
      {own:`gap:8px;padding:0 6px 0 14px`,
        in:`.cb-lamp-word{display:none} .cb-lamp{min-width:50px;width:50px;padding:0}
        .cb-cut-switch button{min-width:44px;padding:0 8px} .cb-version{padding:0 6px 0 4px}`},
      {in:`.cb-head-mid>.cut{font-size:var(--f-lead);letter-spacing:0}`},
      {in:`.cb-version>svg:last-child,.cb-version>.cb-version-n{display:none}`},
      {in:`&:has(${HEAD_MINE}) .cb-version{display:none} &:not(:has(${HEAD_MINE})) :is(${HEAD_ASIDE}){display:none}`},
      {in:`:is(${HEAD_ASIDE}){display:none}`},
      {own:`gap:6px`,in:`.cb-cards-word{display:none} .cb-cards-stack{width:44px;padding:0;justify-content:center}`},
      {in:`.cb-cut-switch+.cb-tool{display:none}`}]
    // The kinds of head, lightest first: a heavier head also takes a lighter one's rule (its own comes in wider).
    // Kinds by what stands at the end: nothing, the director's switch (his column folded, or a closed drawer), 找导演
    // (no director yet; it takes the switch's place). With his cut or not.
    const headChat=':is(.cb-split-nochat:not(.cb-split-narrow),.cb-split-drawer:not(.cb-split-open)) '
    const HEAD_KINDS=[[0,0,''],[1,0,''],[0,44,headChat],[1,44,headChat],[0,81,''],[1,81,'']]
    function headRules(){
      let css=''
      // A film with neither 故事 nor 设定 is not folded for them: at 1000 wide its version keeps its word and 导演 too.
      for(const more of [0,1])for(const [cut,end,root] of HEAD_KINDS)for(const long of [0,1]){
        const head=root+'.cb-view>.cb-head'+(cut?':has(>.cb-cut-keep)':'')+(end===81?':has(>.cb-bind-btn)':'')+
          (long?':has(>.cb-head-long)':':not(:has(>.cb-head-long))')+(more?':has(.cb-story-entry,.cb-cards-stack)':'')
        for(let k=1;k<HEAD_STEPS.length;k++){
          // The board's width is the head's whole width; cb-head's is its content, inside the padding it has by then.
          const step=HEAD_STEPS[k],below=headNeed(k-1,cut,end,long,more)+1
          css+=`@container cb-head (width < ${below-HEAD_PAD[k]}px){${head}{${step.in}}}`
          if(step.own)css+=`@container (width < ${below}px){${head}{${step.own}}}`
        }
      }
      return css
    }
    STYLES.push(`
@scope (.cb-page) to (.cb-chat > *){
 .cb-view>.cb-head{container:cb-head / inline-size}
 .cb-head-mid{display:flex;align-items:center;gap:inherit;flex:0 1 auto;min-width:0}
 .cb-head-mid>.cut{flex:0 1 auto;min-width:0;font-size:var(--f-title);line-height:28px;font-weight:600;letter-spacing:.02em}
 .cb-head-mid>:not(.cut){flex:none}
 /* 找导演: the last thing in the head, where the director's switch would be (there is no director to open yet). */
 .cb-head>.cb-bind-btn{position:static;flex:none;height:44px;padding:0 14px;border:4px solid transparent;border-radius:var(--r-full);white-space:nowrap;
  background:var(--raise) padding-box;color:var(--ink);font-weight:600}
 ${headRules()}
 @container cb-head (width < 400px){.cb-view>.cb-head .cb-head-mid>.cut{font-size:var(--f-lead)}}
}
`)
    return {
      inject:['slots','locale','layout','sessions','sidebarRightTabs','conversation','inputTriggers'],
      apply(ctx){
        host=ctx
        ctx.effect(()=>ctx.locale.register(NS,{zh,en}),'clapperboard: dictionaries')
        t=ctx.locale.bind(NS)
        ctx.effect(()=>pageListeners(),'clapperboard: page listeners')
        // Drafts saved by the first version still hold chips of this source.
        ctx.effect(()=>ctx.inputTriggers.registerSource({
          name:legacy,trigger:'@',order:1000,showGroupTitle:false,candidates:async()=>[],onPick:()=>undefined,
          codec:{clipboardText:old,serialize:async ref=>old(ref)}
        }),'clapperboard: notes')
        if(typeof ctx.inject==='function')ctx.inject(['uiConversation'],scope=>{
          if(!scope.uiConversation?.userText)return
          scope.effect(()=>scope.uiConversation.userText.register(textRule),'clapperboard: sent chips')
        })
        if(typeof ctx.inject==='function')accountDoor(ctx)
        function slot(name,meta,Component){
          ctx.slots.inject(name,()=>ctx.slots.register({name,...meta},Component))
        }
        slot('main',{key:PANEL_ID,locale:NS,children:{'clapperboard.chat':{kind:'single',scope:'session'}}},Page)
        slot('clapperboard.chat',{},ChatBody)
        slot('conversation.input.left',{id:'clapperboard.notes'},Composer)
        slot('conversation.user.text.node',{key:'clapperboard',priority:100},SentChip)
        const tab='dsh-clapperboard.board'
        ctx.effect(()=>ctx.sidebarRightTabs.register({
          id:tab,kind:'clapperboard',keepMounted:true,title:()=>'Clapperboard',
          guide:[{id:'board',order:5,title:()=>'Clapperboard',description:()=>t('板子'),icon:PanelIcon}]
        }),'clapperboard: board tab')
        slot('sidebar.right.pane.tab',{key:tab},Board)
        slot('sidebar.right.pane.tab.title',{key:tab},()=>span('','Clapperboard'))
        // Not a conversation.view: DSH shows such a tab in every session, whatever it is about, and has no way to show it
        // for a film's own session only. The board is in the left panel list and docks on the right.
        slot('sidebar.panellist',{id:PANEL_ID,order:22,locale:NS,label:()=>t('panel')},PanelIcon)
      }
    }
  }
})
