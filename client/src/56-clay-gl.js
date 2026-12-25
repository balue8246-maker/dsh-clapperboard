    // ------------------------------------------------------------------ 白模: the drawing
    // The same solids, light and shadow as skill/scripts/clay/render.mjs, on the graphics card: what he drags here is what
    // the clip shows. Every shape is drawn once for all its places (three calls for the shadow, three for the picture).
    const CLAY_VS=`#version 300 es
in vec3 aPos;in vec3 aNor;in mat4 iM;in vec2 iK;uniform mat4 uVP;out vec3 vP;out vec3 vN;out float vT;
void main(){vec3 p=aPos,n=aNor;if(iK.y>=0.){if(p.z>0.)p.xy*=iK.y;if(n.z==0.)n.z=1.-iK.y;}
vec4 w=iM*vec4(p,1.);vec3 d=vec3(dot(iM[0].xyz,iM[0].xyz),dot(iM[1].xyz,iM[1].xyz),dot(iM[2].xyz,iM[2].xyz));
vP=w.xyz;vN=mat3(iM)*(n/max(d,vec3(1e-12)));vT=iK.x;gl_Position=uVP*w;}`
    const CLAY_FS=`#version 300 es
precision highp float;precision highp sampler2DShadow;
in vec3 vP;in vec3 vN;in float vT;uniform sampler2DShadow uS;uniform mat4 uLV;uniform vec3 uL;uniform vec4 uI;uniform vec3 uB;out vec4 o;
void main(){vec3 n=normalize(vN);float z=1./gl_FragCoord.w,nl=dot(n,uL),lit=0.;
if(nl>0.){vec3 q=(uLV*vec4(vP+n*.018,1.)).xyz*.5+.5;q.z-=.0006;
if(any(lessThan(q.xy,vec2(.002)))||any(greaterThan(q.xy,vec2(.998))))lit=1.;
else for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++)lit+=texture(uS,vec3(q.xy+vec2(i,j)/1024.,q.z))/9.;}
float v=vT*(uI.x+uI.y*(n.z*.5+.5)+uI.z*max(0.,nl)*lit),e=mix(uB.x,uB.y,1.-gl_FragCoord.y/uB.z),f=1.-exp(-uI.w*max(0.,z-5.));
o=vec4(vec3(pow(min(1.,mix(v,e,f)),1./1.12)),1.);}`
    const CLAY_DARK='#version 300 es\nprecision highp float;void main(){}'
    // null: this machine has no WebGL2, and the caller says so.
    function clayGL(canvas){
      const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true})
      if(!gl)return null
      const program=fs=>{
        const p=gl.createProgram()
        for(const [type,src] of [[gl.VERTEX_SHADER,CLAY_VS],[gl.FRAGMENT_SHADER,fs]]){
          const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);gl.attachShader(p,s)
        }
        ;['aPos','aNor','iM'].forEach((n,i)=>gl.bindAttribLocation(p,i,n));gl.bindAttribLocation(p,6,'iK')
        gl.linkProgram(p)
        return gl.getProgramParameter(p,gl.LINK_STATUS)?p:null
      }
      const show=program(CLAY_FS),dark=program(CLAY_DARK)
      if(!show||!dark)return null
      const shapes=Object.entries(Clay.SHAPES).map(([mesh,s])=>{
        const vao=gl.createVertexArray(),buffer=data=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);if(data)gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);return b}
        gl.bindVertexArray(vao)
        buffer(s.p);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0)
        buffer(s.n);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,3,gl.FLOAT,false,0,0)
        const each=buffer()
        for(let i=0;i<5;i++){gl.enableVertexAttribArray(2+i);gl.vertexAttribPointer(2+i,i<4?4:2,gl.FLOAT,false,72,i*16);gl.vertexAttribDivisor(2+i,1)}
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(s.i),gl.STATIC_DRAW)
        return {mesh,vao,each,count:s.i.length,n:0}
      })
      gl.bindVertexArray(null)
      const tex=gl.createTexture(),fbo=gl.createFramebuffer(),S=1024
      gl.bindTexture(gl.TEXTURE_2D,tex);gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT24,S,S)
      for(const [k,x] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE],[gl.TEXTURE_COMPARE_FUNC,gl.LEQUAL]])gl.texParameteri(gl.TEXTURE_2D,k,x)
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,tex,0);gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE)
      gl.bindFramebuffer(gl.FRAMEBUFFER,null)
      const at=(p,n)=>gl.getUniformLocation(p,n),u={vp:at(show,'uVP'),lv:at(show,'uLV'),l:at(show,'uL'),i:at(show,'uI'),b:at(show,'uB'),s:at(show,'uS'),dark:at(dark,'uVP')}
      gl.enable(gl.DEPTH_TEST)
      const run=()=>{for(const s of shapes)if(s.n){gl.bindVertexArray(s.vao);gl.drawElementsInstanced(gl.TRIANGLES,s.count,gl.UNSIGNED_SHORT,0,s.n)}}
      return {
        draw(scene,f){
          const W=canvas.width,H=canvas.height,list=Clay.seen(scene,f,W/H),LV=new Float32Array(Clay.lightView(scene)),{dir,floor,sky,sun,haze,back}=Clay.LIGHT
          for(const s of shapes){
            const mine=list.filter(x=>x.mesh===s.mesh),a=new Float32Array(mine.length*18)
            mine.forEach((x,i)=>{a.set(x.m,i*18);a[i*18+16]=Clay.paleOf(x.tone);a[i*18+17]=s.mesh==='rod'?x.taper??1:-1})
            s.n=mine.length;gl.bindBuffer(gl.ARRAY_BUFFER,s.each);gl.bufferData(gl.ARRAY_BUFFER,a,gl.DYNAMIC_DRAW)
          }
          gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.viewport(0,0,S,S);gl.clear(gl.DEPTH_BUFFER_BIT)
          gl.useProgram(dark);gl.uniformMatrix4fv(u.dark,false,LV);run()
          gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,W,H);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
          gl.useProgram(show);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(u.s,0)
          gl.uniformMatrix4fv(u.vp,false,new Float32Array(Clay.viewProj(Clay.cameraAt(scene,f),W/H)));gl.uniformMatrix4fv(u.lv,false,LV)
          gl.uniform3fv(u.l,dir);gl.uniform4f(u.i,floor,sky,sun,haze);gl.uniform3f(u.b,back[0],back[1],H);run()
          gl.bindVertexArray(null)
        },
        drop(){gl.getExtension('WEBGL_lose_context')?.loseContext()}
      }
    }
    // Behind the stage: the same sky as the clip's, from top to bottom.
    const claySky='linear-gradient('+Clay.LIGHT.back.map(v=>{const g=Math.round(255*Math.pow(v,1/1.12));return 'rgb('+g+' '+g+' '+g+')'}).join(',')+')'
