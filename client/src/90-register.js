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
