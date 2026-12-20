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
