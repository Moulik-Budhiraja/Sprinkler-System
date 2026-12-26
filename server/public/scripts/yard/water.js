import * as T from "three";

const GRAVITY = 9.8;
const DROPS = 3600;
const PUFFS = 90;
export const HEADS = 16; // the most sprinklers one zone can have
export const TURNING = 1.8; // sprinklers that reach this far turn as they spray

// Everything drawn over the still picture checks its depth, so the house hides what is behind it.
export const behind = `
uniform sampler2D sceneDepth;
uniform vec2 pixels;
uniform vec2 range;
float metres(float d){return range.x*range.y/(range.y-d*(range.y-range.x));}
float gap(){return metres(texture2D(sceneDepth,gl_FragCoord.xy/pixels).x)-metres(gl_FragCoord.z);}
`;

const launch = `
attribute vec4 seed;
uniform float time,start,stop,reach,spin,count;
uniform vec3 heads[${HEADS}];
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
// One drop leaves the head every period, each time with a new throw.
struct Drop{vec3 from,at,going;float age,life,shown,roll;};
Drop fly(float period,float far){
 Drop d;
 float turn=floor(time/period+seed.x);
 float left=(turn-seed.x)*period;
 d.age=time-left;
 d.roll=hash(vec2(seed.y*91.7,mod(turn,977.)));
 float roll2=hash(vec2(seed.z*57.3,mod(turn,991.)));
 float share=mix(.1,1.,pow(d.roll,.62))*far;
 bool turning=reach>=${TURNING};
 float up=radians(turning?mix(23.,33.,roll2):mix(52.,72.,roll2));
 float speed=sqrt(share*reach*${GRAVITY}/sin(2.*up));
 float arm=floor(seed.w*3.)*2.0944;
 float a=spin+left*.95+arm+(roll2-.5)*.2*d.roll+(seed.y-.5)*.22*seed.y*seed.y;
 // Small ones spray all the way round instead of turning
 if(!turning)a=6.2832*fract(seed.y*13.7+roll2*3.1);
 d.from=heads[int(min(count-1.,floor(fract(seed.x*31.7)*count)))];
 vec3 v=vec3(cos(a)*cos(up),sin(up),sin(a)*cos(up))*speed;
 d.life=2.*v.y/${GRAVITY};
 d.at=d.from+vec3(0.,.04,0.)+v*d.age-vec3(0.,.5*${GRAVITY}*d.age*d.age,0.);
 d.going=v-vec3(0.,${GRAVITY}*d.age,0.);
 d.shown=step(start,left)*step(left,stop);
 return d;
}`;

const light = `
uniform vec3 sun;
uniform float day;
// Water glows when the sun is behind it.
vec3 lit(vec3 ray){
 float through=pow(max(0.,dot(ray,sun)),3.);
 return mix(vec3(.42,.5,.62),mix(vec3(1.,.93,.85),vec3(1.),smoothstep(.05,.4,sun.y))*(.93+.3*through),day);
}`;

const dropVertex = `${launch}
varying vec2 at;
varying float strength;
varying vec3 ray;
uniform float unit;
void main(){
 Drop d=fly(.95,1.);
 vec4 view=viewMatrix*vec4(d.at,1.);
 vec3 going=(viewMatrix*vec4(d.going,0.)).xyz;
 vec2 along=going.xy/max(.001,length(going.xy));
 float pixel=-view.z*unit;
 float width=mix(.014,.034,d.roll);
 // Fine sprays need bigger drops to show among leaves
 float drawn=max(width,pixel*1.55)*(reach<${TURNING}?1.5:1.);
 float stretch=.02+length(going.xy)*.02;
 at=position.xy*2.;
 view.xy+=along*position.y*max(stretch,drawn)+vec2(-along.y,along.x)*position.x*drawn;
 strength=d.shown*step(d.age,d.life)*(reach<${TURNING}?.95:mix(.5,.85,width/drawn))*mix(1.,.6,d.age/d.life);
 ray=normalize(d.at-cameraPosition);
 gl_Position=strength>0.?projectionMatrix*view:vec4(2.,2.,2.,1.);
}`;

const dropFragment = `${behind}${light}
varying vec2 at;
varying float strength;
varying vec3 ray;
void main(){
 if(gap()<-.05)discard;
 float a=strength*(1.-smoothstep(.2,1.,abs(at.x)))*(1.-smoothstep(.3,1.,abs(at.y)));
 gl_FragColor=vec4(lit(ray)*a,a*.9);
}`;

const puffVertex = `${launch}
varying vec2 at;
varying float strength;
varying vec3 ray;
void main(){
 Drop d=fly(1.9,.95);
 float t=min(1.,d.age/1.9);
 float land=min(d.age,d.life*.8);
 vec3 p=d.from+(d.at-d.from)*vec3(1.,0.,1.)*(land/max(.01,d.age));
 p.y=d.from.y+.12+.42*sin(3.1416*t)*d.roll+.1*t;
 p.x+=.35*t;
 at=position.xy*2.;
 float size=mix(.35,1.15,t)*mix(.7,1.2,seed.y)*min(1.,.4+reach*.2);
 vec4 view=viewMatrix*vec4(p,1.);
 view.xy+=position.xy*size;
 strength=d.shown*sin(3.1416*t)*.075;
 ray=p-cameraPosition;
 gl_Position=strength>0.?projectionMatrix*view:vec4(2.,2.,2.,1.);
}`;

const puffFragment = `${behind}${light}
varying vec2 at;
varying float strength;
varying vec3 ray;
// A rainbow sits about 41 degrees from the point opposite the sun.
vec3 bow(vec3 r){
 float a=degrees(acos(clamp(dot(r,-sun),-1.,1.)));
 vec3 c=1.-smoothstep(0.,1.1,abs(vec3(a)-vec3(42.2,41.3,40.4)));
 return c*smoothstep(.02,.1,sun.y)*(1.-smoothstep(.62,.7,sun.y));
}
void main(){
 float round=1.-dot(at,at);
 if(round<=0.)discard;
 float a=strength*round*round*clamp(gap()/.35,0.,1.);
 vec3 r=normalize(ray);
 gl_FragColor=vec4(lit(r)*a+bow(r)*a*.5*day,a);
}`;

function scatter(count, seed) {
  let state = seed;
  const next = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const geometry = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1, 1));
  geometry.setAttribute("seed", new T.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, next), 4));
  geometry.instanceCount = count;
  return geometry;
}

const water = (much) => ({ drops: scatter(DROPS * much, 71), puffs: scatter(PUFFS * much, 1337) });
const one = water(1);
const row = water(2.5);

// One sprinkler's water. `shared` holds the uniforms that every part of the scene uses.
export function makeSpray(shared, phase, many) {
  const { drops, puffs } = many ? row : one;
  const own = {
    heads: { value: Array.from({ length: HEADS }, () => new T.Vector3()) },
    count: { value: 1 },
    reach: { value: 3 },
    spin: { value: phase },
    start: { value: 1e9 },
    stop: { value: -1e9 },
  };
  const layer = (geometry, vertexShader, fragmentShader, order) => {
    const mesh = new T.Mesh(
      geometry,
      new T.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { ...shared, ...own },
        transparent: true,
        side: T.DoubleSide,
        depthTest: false,
        depthWrite: false,
        blending: T.CustomBlending,
        blendSrc: T.OneFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
      })
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    return mesh;
  };
  const group = new T.Group();
  group.add(layer(puffs, puffVertex, puffFragment, 2), layer(drops, dropVertex, dropFragment, 3));
  group.visible = false;
  return { group, uniforms: own };
}
