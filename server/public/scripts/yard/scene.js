import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { sceneHour } from "./sun.js";
import { behind, HEADS, makeSpray, TURNING } from "./water.js";

const ZONES = 8;
const FOV = 24;
const MAX_DISTANCE = 160;
const HEAD = 0.34; // how far a head stands out of the grass, a little larger than life
const HOME = { theta: 1.02, phi: 0.98 };
const HOME_TALL = { theta: 0.3, phi: 0.62 };

const screenVertex = "varying vec2 at;void main(){at=uv;gl_Position=vec4(position.xy,0.,1.);}";

// Lays wet ground and the pick rings over the still picture, wherever the ground really is.
const groundFragment = `
varying vec2 at;
uniform sampler2D frame,sceneDepth;
uniform mat4 unproject;
uniform vec4 spots[${ZONES * HEADS}]; // x, z, reach, zone, for every sprinkler with something to show
uniform int count;
uniform vec4 marks[${ZONES}]; // wet, picked, waiting, raining
uniform float ground,time,day;
uniform vec3 sun,eye,ringColour;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
// Sprinklers side by side water one shape
float blend(float a,float b){float h=max(1.4-abs(a-b),0.)/1.4;return min(a,b)-h*h*.35;}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
void main(){
 vec3 c=texture2D(frame,at).rgb;
 if(count==0){gl_FragColor=vec4(c,1.);return;}
 float z=texture2D(sceneDepth,at).x;
 vec4 q=unproject*vec4(vec3(at,z)*2.-1.,1.);
 vec3 p=q.xyz/q.w;
 vec3 dx=dFdx(p),dy=dFdy(p);
 vec3 n=normalize(cross(dx,dy));
 float pixel=max(length(dx.xz),length(dy.xz));
 if(z<1.&&p.y<ground+.46&&abs(n.y)>.6&&pixel<.5){
  float wet=0.,rain=0.,ring=0.,fill=0.;
  float rough=(noise(p.xz*2.3)-.5)*.7;
  // Each row is contiguous. Finish it before looking at the next one so
  // every fragment only keeps the distance and direction of one zone.
  int i=0;
  while(i<count){
   vec4 spot=spots[i++];
   int zone=int(spot.w);
   vec4 mark=marks[zone];
   float r=spot.z;
   vec2 side=p.xz-spot.xy;
   float d=length(side)-r;
   while(i<count){
    vec4 head=spots[i];
    if(head.w!=spot.w)break;
    vec2 away=p.xz-head.xy;
    float next=length(away)-head.z;
    if(next<d)side=away;
    d=blend(d,next);
    i++;
   }
   if(d>1.)continue;
   float near=1.-smoothstep(-r*.3,r*.04,d+rough*min(1.,r*.4));
   wet=max(wet,near*mark.x);
   rain=max(rain,near*mark.w);
   float line=1.-smoothstep(.02,.02+pixel*1.2,abs(d)-.012);
   if(line>0.){
    float dash=mark.z>0.?smoothstep(.0,.08,abs(fract(atan(side.y,side.x)*floor(r*8.)/6.28318+.5)-.5)-.17):0.;
    ring=max(ring,line*max(mark.y,mark.z*dash));
   }
   fill=max(fill,step(d,0.)*(.10+.12*smoothstep(-r*.5,0.,d))*mark.y);
  }
  if(wet>0.){
   float grey=1.-clamp((max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b)))*4.,0.,1.);
   vec3 soaked=c*mix(vec3(.66,.74,.62),vec3(.6,.63,.68),grey);
   c=mix(c,soaked,wet*.85);
   vec3 ray=normalize(p-eye);
   vec3 r=reflect(ray,vec3(0.,1.,0.));
   float shine=pow(max(0.,dot(r,sun)),40.)*day;
   c+=wet*grey*(.1+.5*pow(1.-max(0.,-ray.y),3.))*mix(.25,1.,day)*(.7+.5*noise(p.xz*3.+time*.4))*.6+wet*shine*grey*.6;
  }
  if(rain>0.){
   // Drops landing and catching the light
   float cell=max(.05,pixel*1.5);
   vec2 g=p.xz/cell; vec2 id=floor(g);
   float k=hash(id),beat=floor(time*7.+k*13.);
   float spark=step(.965,hash(id+beat*1.7))*(1.-smoothstep(.15,.5,length(fract(g)-.5)));
   c+=spark*rain*mix(.12,.42,day);
  }
  c=mix(c,ringColour,clamp(fill+ring*.95,0.,1.));
 }
 gl_FragColor=vec4(c,1.);
}`;

const headVertex = `
varying vec3 n;
void main(){
 n=normal;
 gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
}`;
const headFragment = `${behind}
varying vec3 n;
uniform vec3 sun;
uniform float day;
void main(){
 if(gap()<-.03)discard;
 vec3 N=normalize(n);
 float key=max(0.,dot(N,sun))*day+.35*max(0.,N.y)+.22;
 gl_FragColor=vec4(vec3(.17,.18,.2)*mix(.45,1.5,day)*key*1.9+pow(max(0.,N.y),8.)*.05,1.);
}`;

const ease = (t) => t * t * (3 - 2 * t);
const clamp = T.MathUtils.clamp;

export async function openYard(canvas, settings) {
  const { house } = settings;
  const { makeWorld } = await import(house ?? "./sample.js");
  // The house already resolves its own multisampled frame. The final pass is
  // a screen-sized rectangle and soft drops, with no need for another resolve.
  const renderer = new T.WebGLRenderer({ canvas, powerPreference: "high-performance" });
  renderer.outputColorSpace = T.LinearSRGBColorSpace;
  const world = await makeWorld(renderer, house && new URL(house, location.href));

  return connectYard(renderer, world, settings);
}

export async function connectYard(renderer, world, { spots: saved, time = new Date() }) {
  const canvas = renderer.domElement;
  const camera = new T.PerspectiveCamera(FOV, 1, 1, 300);
  camera.position.set(30, 30, 30);
  const orbit = new OrbitControls(camera, canvas);
  Object.assign(orbit, {
    enableDamping: true,
    dampingFactor: 0.12,
    rotateSpeed: 0.7,
    zoomToCursor: true,
    screenSpacePanning: false,
    minPolarAngle: 0.05,
    maxPolarAngle: 1.45,
    minDistance: 12,
    maxDistance: MAX_DISTANCE,
  });

  const shared = {
    sceneDepth: { value: world.depth },
    pixels: { value: new T.Vector2(1, 1) },
    range: { value: new T.Vector2(1, 100) },
    sun: { value: world.sun },
    day: { value: 1 },
    time: { value: 0 },
    unit: { value: 0.001 },
  };

  const material = new T.ShaderMaterial({ vertexShader: headVertex, fragmentShader: headFragment, uniforms: shared });
  // Body and cap share one profile and every head uses the same draw.
  const profile = [[0.085, 0], [0.075, HEAD - 0.055], [0.1, HEAD - 0.055], [0.1, HEAD + 0.015], [0, HEAD + 0.015]];
  const shape = new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), 16);
  const heads = new T.InstancedMesh(shape, material, ZONES * HEADS);
  heads.frustumCulled = false;
  heads.instanceMatrix.setUsage(T.DynamicDrawUsage);
  heads.count = 0;
  const matrix = new T.Matrix4();
  let headsMoved = true;
  const zones = Array.from({ length: ZONES }, (_, i) => {
    const spray = makeSpray(shared, i * 1.7, world.spots[i + 1]?.heads?.length > 1);
    return { zone: i + 1, x: 0, z: 0, placed: false, heads: [], reach: 0, spray, rise: 0, wet: 0, rain: 0, picked: 0, waiting: 0, want: {} };
  });
  const overlay = new T.Scene();
  overlay.add(heads);
  for (const { spray } of zones) overlay.add(spray.group);

  const ground = {
    unproject: { value: new T.Matrix4() },
    spots: { value: Array.from({ length: ZONES * HEADS }, () => new T.Vector4()) },
    count: { value: 0 },
    marks: { value: zones.map(() => new T.Vector4()) },
    ground: { value: world.ground },
    eye: { value: camera.position },
    ringColour: { value: new T.Color(0.16, 0.58, 1) },
  };
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const plane = new T.PlaneGeometry(2, 2);
  function picture(frame, count) {
    const scene = new T.Scene();
    const sheet = new T.Mesh(plane, new T.ShaderMaterial({
      vertexShader: screenVertex,
      fragmentShader: groundFragment,
      uniforms: { ...shared, ...ground, frame: { value: frame }, count },
      depthTest: false,
      depthWrite: false,
    }));
    sheet.frustumCulled = false;
    scene.add(sheet);
    return scene;
  }
  const backdrop = picture(world.frame, ground.count);

  // Resizing the canvas waits for the GPU. When motion gets slow, draw the
  // house and water on one smaller grid and enlarge the finished picture.
  // A count of zero copies it with the shader the opening view already used.
  const motion = new T.WebGLRenderTarget(1, 1);
  const present = picture(motion.texture, { value: 0 });

  // A world gives each zone it knows as [x, z], or { at: [x, z], heads: [[x, z, height]], reach }
  // for a row of sprinklers. Zones it leaves out wait beside the yard until someone puts them in.
  for (const item of zones) {
    item.beside = [world.bounds.x[1] + 1.4, world.bounds.z[1] - 1.5 - 2 * (item.zone - 1)];
    const spot = world.spots[item.zone] ?? item.beside;
    const { at, heads = [at], reach = world.reach?.[item.zone] ?? 3 } = Array.isArray(spot) ? { at: spot } : spot;
    [item.x, item.z] = at;
    item.placed = Boolean(world.spots[item.zone]);
    item.reach = reach;
    item.heads = heads.slice(0, HEADS).map(([x, z, height = world.ground]) => ({ dx: x - at[0], dz: z - at[1], height }));
    item.scale = reach < TURNING ? 0.62 : 1;
  }
  const headsOf = (item) => item.heads.map(({ dx, dz, height }) => ({ x: item.x + dx, z: item.z + dz, height }));

  function layOut() {
    for (const item of zones) {
      const { heads, reach, count } = item.spray.uniforms;
      reach.value = item.reach;
      count.value = item.heads.length;
      headsOf(item).forEach(({ x, z, height }, i) => heads.value[i].set(x, height + HEAD * item.scale, z));
    }
    headsMoved = pinsMoved = true;
    refresh();
  }

  function placeHeads() {
    heads.count = 0;
    for (const { x, z, heads: row, rise, scale } of zones) {
      if (!rise) continue;
      const offset = HEAD * 1.2 * (1 - ease(rise));
      matrix.makeScale(scale, scale, scale);
      for (const { dx, dz, height } of row) {
        matrix.setPosition(x + dx, height - offset, z + dz);
        heads.setMatrixAt(heads.count++, matrix);
      }
    }
    heads.visible = heads.count > 0;
    heads.instanceMatrix.needsUpdate = true;
    headsMoved = false;
  }

  // Only what shows is worked out for every pixel
  function markGround() {
    let count = 0;
    for (const item of zones) {
      if (!item.placed || !(item.wet || item.picked || item.waiting || item.rain)) continue;
      for (const { dx, dz } of item.heads) ground.spots.value[count++].set(item.x + dx, item.z + dz, item.reach, item.zone - 1);
    }
    ground.count.value = count;
  }

  // Moves a zone and all its sprinklers, or puts it back beside the yard when no place is given
  function moveSpot(zone, x, z) {
    const item = zones[zone - 1];
    const { bounds } = world;
    item.placed = x !== undefined;
    if (item.placed) {
      item.x = clamp(x, bounds.x[0], bounds.x[1]);
      item.z = clamp(z, bounds.z[0], bounds.z[1]);
    } else [item.x, item.z] = item.beside;
    layOut();
  }

  /* ------------------------------------------------------------------ view */

  const size = { width: 1, height: 1, ratio: 1 };
  const inset = { top: 0, right: 0, bottom: 0, left: 0 };
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let hour = sceneHour(time, world);
  let sweep = null; // the sun on its way to another time
  let mode = "follow";
  let tween = null;
  let stale = true; // the still picture needs drawing again
  let frame = 0;
  let drying = 0;
  let ready = false;
  let pinsMoved = true;
  let cameraMoved = true;
  let onDraw = () => {};
  let moved = false; // the person has turned the view themselves
  let watching = "";

  function refresh() {
    if (!ready || frame) return;
    clearTimeout(drying);
    drying = 0;
    frame = requestAnimationFrame(tick);
  }
  function redraw() {
    stale = true;
    refresh();
  }

  // The centre and distance that fit some points inside the free part of the screen
  function fit(points, { theta, phi }) {
    const width = Math.max(80, size.width - inset.left - inset.right);
    const height = Math.max(80, size.height - inset.top - inset.bottom);
    const probe = new T.PerspectiveCamera(FOV, size.width / size.height, 1, 1000);
    const target = new T.Box3().setFromPoints(points).getCenter(new T.Vector3());
    const at = new T.Vector3();
    let radius = 40;
    for (let i = 0; i < 24; i++) {
      probe.position.setFromSphericalCoords(radius, phi, theta).add(target);
      probe.lookAt(target);
      probe.updateMatrixWorld();
      const box = new T.Box2();
      for (const point of points) {
        at.copy(point).project(probe);
        box.expandByPoint(new T.Vector2((at.x * size.width) / 2, (at.y * size.height) / 2));
      }
      const span = box.getSize(new T.Vector2());
      const middle = box.getCenter(new T.Vector2());
      const metres = (2 * radius * Math.tan(T.MathUtils.degToRad(FOV) / 2)) / size.height;
      at.setFromMatrixColumn(probe.matrixWorld, 0).multiplyScalar(middle.x * metres);
      target.add(at);
      at.setFromMatrixColumn(probe.matrixWorld, 1).multiplyScalar(middle.y * metres);
      target.add(at);
      radius = Math.max(orbit.minDistance, radius * Math.max(span.x / width, span.y / height));
    }
    return { target, theta, phi, radius };
  }

  const corners = ({ x, z }, low, high) =>
    x.flatMap((a) => z.flatMap((b) => [new T.Vector3(a, low, b), new T.Vector3(a, high, b)]));

  const everything = () => [
    ...corners(world.bounds, world.ground - 0.3, world.ground),
    ...corners(world.house, 0, world.house.y),
  ];

  function wholeYard() {
    return fit(everything(), size.height > size.width ? HOME_TALL : HOME);
  }

  // Stands on the side of the house where the water is
  function closeUp(list) {
    const middle = new T.Vector3((world.house.x[0] + world.house.x[1]) / 2, 0, (world.house.z[0] + world.house.z[1]) / 2);
    const all = list.flatMap(headsOf);
    const x = all.reduce((sum, i) => sum + i.x, 0) / all.length - middle.x;
    const z = all.reduce((sum, i) => sum + i.z, 0) / all.length - middle.z;
    const theta = Math.atan2(x, z);
    // Enough of the yard around it to know where you are, but nothing past its edge
    const { bounds } = world;
    const around = size.height > size.width ? 5.5 : 8;
    const near = (at, [low, high]) => [clamp(at - around, low, high), clamp(at + around, low, high)];
    const points = all.flatMap((i) => corners({ x: near(i.x, bounds.x), z: near(i.z, bounds.z) }, world.ground, world.ground + 1.4));
    return fit(points, { theta, phi: 1.02 });
  }

  function go(view, instant) {
    // Allow the whole move, even if someone grabs the camera halfway through.
    orbit.maxDistance = Math.max(orbit.maxDistance, view.radius);
    const from = new T.Spherical().setFromVector3(camera.position.clone().sub(orbit.target));
    let { theta } = view;
    while (theta - from.theta > Math.PI) theta -= 2 * Math.PI;
    while (theta - from.theta < -Math.PI) theta += 2 * Math.PI;
    const unchanged = orbit.target.distanceToSquared(view.target) < 1e-8 &&
      Math.abs(from.radius - view.radius) < 0.0001 && Math.abs(from.phi - view.phi) < 1e-6 && Math.abs(from.theta - theta) < 1e-6;
    tween = {
      from: { target: orbit.target.clone(), radius: from.radius, phi: from.phi, theta: from.theta },
      to: { ...view, theta },
      began: performance.now(),
      length: instant || unchanged || still.matches ? 0 : 1300,
    };
    refresh();
  }

  const running = () => zones.filter((i) => i.placed && i.want.running);
  function frameView() {
    if (mode === "plan") return fit(everything(), { theta: size.height > size.width ? 0 : Math.PI / 2, phi: 0.16 });
    const watched = mode === "follow" ? running() : [];
    if (!watched.length) return wholeYard();
    return closeUp([...watched, ...zones.filter((i) => i.placed && i.want.picked)]);
  }

  // Follows the water when it starts, moves or stops, but leaves a view someone chose alone
  function follow(instant) {
    if (moved) return refresh();
    go(frameView(), instant);
  }

  function stepTween(now) {
    const t = tween.length ? clamp((now - tween.began) / tween.length, 0, 1) : 1;
    const f = ease(t);
    const { from, to } = tween;
    const mix = (a, b) => (f === 1 ? b : a + (b - a) * f);
    orbit.target.lerpVectors(from.target, to.target, f);
    camera.position
      .setFromSphericalCoords(mix(from.radius, to.radius), mix(from.phi, to.phi), mix(from.theta, to.theta))
      .add(orbit.target);
    camera.lookAt(orbit.target);
    if (t === 1) {
      tween = null;
      // A tall phone can need more room. Restore the normal limit when it fits.
      orbit.maxDistance = Math.max(MAX_DISTANCE, to.radius);
      // Keep the controls in sync with the final camera position. Otherwise
      // their next update redraws the same house, even on the first view.
      orbit.update();
    }
  }

  /* --------------------------------------------------------------- drawing */

  // The scene is drawn at full detail when it rests and lighter while it moves on slow devices
  let detail = 1;
  let slow = 0;
  let settle = 0;
  let moving = false;
  function setDetail(next) {
    if (next === detail) return;
    detail = next;
    applySize();
  }
  function applySize() {
    const { width, height, ratio } = size;
    const nativeWidth = Math.max(1, Math.round(width * ratio));
    const nativeHeight = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== nativeWidth || canvas.height !== nativeHeight) renderer.setSize(nativeWidth, nativeHeight, false);
    const w = Math.round(nativeWidth * detail);
    const h = Math.round(nativeHeight * detail);
    if (detail < 1) motion.setSize(w, h);
    world.resize(w, h);
    shared.pixels.value.set(w, h);
    camera.aspect = width / height;
    pinsMoved = stale = true;
  }

  const SPEEDS = { rise: 5, picked: 7, waiting: 7, rain: 1.4 };
  function stepZones(dt, time, elapsed) {
    let busy = false;
    for (const item of zones) {
      const { spray } = item;
      const want = item.placed ? item.want : {};
      const goals = {
        rise: want.running || want.picked || want.waiting ? 1 : 0,
        picked: want.picked ? 1 : 0,
        waiting: want.waiting ? 1 : 0,
        rain: want.running ? 1 : 0,
      };
      for (const [key, goal] of Object.entries(goals)) {
        const next = item[key] + clamp(goal - item[key], -dt * SPEEDS[key], dt * SPEEDS[key]);
        if (key === "rise" && next !== item.rise) headsMoved = true;
        busy ||= next !== item[key];
        item[key] = next;
      }
      // Grass soaks slowly and stays dark for a while after
      const goal = want.running ? 1 : 0;
      const wet = item.wet + clamp(goal - item.wet, -elapsed / 25, dt / 5);
      item.wet = wet;

      const { start, stop } = spray.uniforms;
      if (want.running && !item.flowing) {
        item.flowing = true;
        start.value = item.already ? -1e9 : time + 0.15;
        stop.value = 1e9;
        if (item.already) {
          item.wet = item.rain = item.rise = 1;
          headsMoved = true;
        }
      } else if (!want.running && item.flowing) {
        item.flowing = false;
        stop.value = time;
      }
      item.already = false;
      spray.group.visible = item.flowing || time - stop.value < 2.5;
      busy ||= spray.group.visible;

      ground.marks.value[item.zone - 1].set(ease(item.wet), item.picked, item.waiting, item.rain);
    }
    if (headsMoved) placeHeads();
    markGround();
    return busy;
  }

  let last = 0;
  function tick(now) {
    const gapMs = now - last;
    const dt = Math.min(0.05, gapMs / 1000);
    last = now;
    shared.time.value += dt;

    const changingLight = Boolean(sweep);
    if (sweep) {
      const t = sweep.length ? clamp((now - sweep.began) / sweep.length, 0, 1) : 1;
      hour = sweep.from + (sweep.to - sweep.from) * ease(t);
      if (t === 1) sweep = null;
      lighten();
      stale = true;
    }

    // OrbitControls filters out tiny residual motion, and reports changes
    // made by pointer events between frames (including zoom-to-cursor).
    if (tween) {
      stepTween(now);
      cameraMoved = true;
    } else orbit.update();
    const turning = cameraMoved;
    cameraMoved = false;
    if (turning) pinsMoved = stale = true;
    const wasMoving = moving;
    moving = turning || changingLight;
    if (moving) {
      // Only count consecutive motion frames. The pause before an input says
      // nothing about the GPU, but a very slow frame during a drag does.
      if (wasMoving) slow = clamp(slow + (gapMs > 42 ? 5 : gapMs > 20 ? 3 : -1), 0, 12);
      if (slow > 5) setDetail(0.6);
      settle = now;
    } else if (detail < 1 && now - settle > 160) setDetail(1);

    if (stale) {
      stale = false;
      const distance = camera.position.distanceTo(orbit.target);
      camera.near = Math.max(0.5, distance - 45);
      camera.far = distance + 60;
      camera.setViewOffset(size.width, size.height, (inset.right - inset.left) / 2, (inset.bottom - inset.top) / 2, size.width, size.height);
      camera.updateMatrixWorld();
      world.draw(camera, hour);
      ground.unproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      shared.range.value.set(camera.near, camera.far);
      shared.unit.value = (2 * Math.tan(T.MathUtils.degToRad(FOV) / 2)) / shared.pixels.value.y;
    }
    const busy = stepZones(dt, shared.time.value, gapMs / 1000);

    renderer.setRenderTarget(detail < 1 ? motion : null);
    renderer.autoClear = true;
    renderer.render(backdrop, flat);
    renderer.autoClear = false;
    renderer.render(overlay, camera);
    renderer.autoClear = true;
    if (detail < 1) {
      renderer.setRenderTarget(null);
      renderer.render(present, flat);
    }
    if (pinsMoved) {
      pinsMoved = false;
      onDraw();
    }
    frame = 0;
    if (busy || turning || tween || sweep || detail < 1) refresh();
    // Only a slow change in lawn colour remains. A new input wakes it immediately.
    else if (zones.some((item) => item.wet > 0)) drying = setTimeout(refresh, 120);
  }

  /* ---------------------------------------------------------------- pointer */

  const ray = new T.Raycaster();
  function groundAt(clientX, clientY) {
    const box = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2),
      camera
    );
    return ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -world.ground), new T.Vector3());
  }
  function zoneAt(clientX, clientY) {
    const point = groundAt(clientX, clientY);
    if (!point) return null;
    const near = zones
      .filter((i) => i.placed)
      .flatMap((i) => headsOf(i).map(({ x, z }) => ({ zone: i.zone, away: Math.hypot(x - point.x, z - point.z), reach: i.reach })))
      .sort((a, b) => a.away - b.away)[0];
    return near?.away < Math.min(1.6, near.reach) ? near.zone : null;
  }
  const above = new T.Vector3();
  function screenAt(zone) {
    const { x, z } = zones[zone - 1];
    const box = [world.ground, world.ground + 1.5].map((y) => {
      above.set(x, y, z).project(camera);
      return { x: ((above.x + 1) / 2) * size.width, y: ((1 - above.y) / 2) * size.height };
    });
    return { foot: box[0], top: box[1] };
  }

  orbit.addEventListener("start", () => {
    tween = null;
    moved = true;
    refresh();
  });
  orbit.addEventListener("change", () => {
    cameraMoved = true;
    refresh();
  });
  canvas.addEventListener("webglcontextlost", () => {
    ready = false;
    cancelAnimationFrame(frame);
    clearTimeout(drying);
    orbit.dispose();
  }, { once: true });

  /* ----------------------------------------------------------------- start */

  function resize() {
    size.width = canvas.clientWidth || 1;
    size.height = canvas.clientHeight || 1;
    const most = Math.min(size.width, size.height) < 600 ? 2.2e6 : 4e6;
    size.ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(most / (size.width * size.height)));
    applySize();
    follow(true);
  }

  layOut();
  for (const { zone } of zones) if (saved?.[zone]) moveSpot(zone, ...saved[zone]);
  const lighten = () => (shared.day.value = clamp((Math.sin(((hour - 6) * Math.PI) / 12) + 0.14) / 0.36, 0, 1));
  lighten();
  // Start compiling even the hidden water materials before the first run.
  await Promise.all([world.load(hour, redraw), renderer.compileAsync(backdrop, flat)]);
  renderer.compile(overlay, camera);
  if (renderer.getContext().isContextLost()) throw new Error("The yard lost its graphics context");
  ready = true;

  return {
    place: world,
    resize,
    screenAt,
    groundAt,
    zoneAt,
    moveSpot,
    spot: (zone) => [zones[zone - 1].x, zones[zone - 1].z],
    placed: (zone) => zones[zone - 1].placed,
    onDraw: (listener) => (onDraw = listener),
    setHour(next) {
      if (Math.abs(next - (sweep?.to ?? hour)) < 0.05) return;
      sweep = { from: hour, to: next, began: performance.now(), length: still.matches || Math.abs(next - hour) < 0.5 ? 0 : 1100 };
      refresh();
    },
    setView(next) {
      if (next === mode) return;
      mode = next;
      moved = false;
      follow();
    },
    setInset(next) {
      if (Object.keys(inset).every((side) => inset[side] === next[side])) return;
      Object.assign(inset, next);
      pinsMoved = true;
      redraw();
      if (!moved) follow();
    },
    // `already` marks water that was on before the page opened, so it is not shown starting
    show(states, already) {
      pinsMoved = true;
      zones.forEach((item) => {
        item.want = states[item.zone] ?? {};
        item.already = already;
      });
      const now = running().length ? zones.filter((i) => i.want.running || i.want.picked).map((i) => i.zone).join() : "";
      if (now !== watching) {
        watching = now;
        moved = false;
        follow(already);
      }
      refresh();
    },
  };
}
