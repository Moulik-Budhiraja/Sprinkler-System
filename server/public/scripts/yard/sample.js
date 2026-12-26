import * as T from "three";

// A plain house on a corner lot. A model of the real one can take its place, see the README.
const HOUSE = { x: [0, 10], z: [0, 14], y: 8 };
const BOUNDS = { x: [-3, 17], z: [-7, 23] };

export async function makeWorld(renderer) {
  const scene = new T.Scene();
  const paint = (color) => new T.MeshStandardMaterial({ color, roughness: 0.95 });
  const box = (x, y, z, w, h, d, color) => {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), typeof color === "string" ? paint(color) : color);
    mesh.position.set(x + w / 2, y + h / 2, z + d / 2);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };

  const soil = "#8a6a4c";
  const [left, right] = BOUNDS.x;
  const [back, front] = BOUNDS.z;
  box(left, -0.9, back, right - left, 0.7, front - back, soil);
  box(left, -0.2, back, right - left, 0.2, front - back, "#6f9f4d");
  box(0.6, 0, 14, 5.2, 0.03, 9, "#6b6e72"); // driveway
  box(7, 0, 14, 1.6, 0.04, 9, "#cdbfa8"); // path
  box(0.6, 0, -4.2, 8.8, 0.05, 4.2, "#cdbfa8"); // patio

  const wall = "#e9e3d8";
  const dark = "#39424c";
  box(0, 0, 0, 10, 5.6, 14, wall);
  box(1, 0, 14, 4.6, 2.5, 0.06, "#f6f4ef"); // garage door
  box(7.2, 0, 14, 1.2, 2.3, 0.06, "#2f5d7c"); // front door
  const glass = new T.MeshStandardMaterial({ color: dark, roughness: 0.3, emissive: "#ffc98a", emissiveIntensity: 0 });
  for (const x of [1.2, 4.2, 7.2]) box(x, 3.4, 14, 1.7, 1.4, 0.05, glass);
  for (const z of [1.5, 5.5, 9.5]) for (const y of [0.9, 3.4]) box(10, y, z, 0.05, 1.4, 1.8, glass);
  for (const x of [1.4, 5.8]) box(x, 0.6, -0.05, 2.6, 1.8, 0.05, glass);

  const roof = new T.BufferGeometry();
  const e = 0.5;
  const [a, b, c, d] = [[-e, -e], [10 + e, -e], [10 + e, 14 + e], [-e, 14 + e]].map(([x, z]) => [x, 5.6, z]);
  const [r, s] = [[5, 8.4, 4.4], [5, 8.4, 9.6]];
  roof.setAttribute("position", new T.Float32BufferAttribute([a, r, b, d, c, s, b, r, s, b, s, c, a, d, s, a, s, r, a, b, c, a, c, d].flat(), 3));
  roof.computeVertexNormals();
  const top = new T.Mesh(roof, new T.MeshStandardMaterial({ color: "#5c6067", roughness: 0.9, side: T.DoubleSide }));
  top.castShadow = top.receiveShadow = true;
  scene.add(top);

  const bush = (x, z, size, color = "#47753a") => {
    const mesh = new T.Mesh(new T.IcosahedronGeometry(size, 3), paint(color));
    mesh.position.set(x, size * 0.75, z);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  };
  for (let z = -6; z < 12; z += 1.5) bush(16, z, 0.72);
  for (let x = -2; x < 16; x += 1.5) bush(x, -6.2, 0.72);
  for (const [x, z] of [[-1.7, 4], [14, 18.6]]) {
    box(x - 0.14, 0, z - 0.14, 0.28, 2.2, 0.28, "#6d4e37");
    const crown = new T.Mesh(new T.IcosahedronGeometry(1.7, 4), paint("#55883f"));
    crown.position.set(x, 3.3, z);
    crown.castShadow = crown.receiveShadow = true;
    scene.add(crown);
  }

  const sun = new T.DirectionalLight("#fff", 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 90 });
  sun.shadow.normalBias = 0.05;
  sun.target.position.set(7, 0, 8);
  const sky = new T.HemisphereLight("#dcebff", "#8f9a78", 1);
  scene.add(sun, sun.target, sky);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;

  const target = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: 4, depthTexture: new T.DepthTexture(1, 1) });
  const frame = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const develop = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: { picture: { value: target.texture } },
      vertexShader: "varying vec2 at;void main(){at=uv;gl_Position=vec4(position.xy,0.,1.);}",
      fragmentShader:
        "varying vec2 at;uniform sampler2D picture;void main(){vec3 c=texture2D(picture,at).rgb;gl_FragColor=vec4(pow(min(c,1.),vec3(1./2.2)),1.);}",
      depthTest: false,
      depthWrite: false,
    })
  );
  develop.frustumCulled = false;
  const screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const towards = new T.Vector3(0, 1, 0);
  const day = new T.Color("#e7e7e2");
  const dusk = new T.Color("#22262e");
  scene.background = day.clone();

  return {
    spots: {
      1: { at: [14, 21] },
      2: { at: [10.6, 17.4] },
      3: { at: [-1.6, 18.5] },
      4: { at: [13, 13] },
      5: { at: [13, 7.5] },
      6: { at: [13, 1.5] },
      // One zone can be a row of small sprinklers, like these along the hedge
      7: { at: [8, -5.4], heads: [-1, 1, 3, 5, 7, 9, 11, 13, 15].map((x) => [x, -5.4]), reach: 1.2 },
      8: { at: [-1.6, 4] },
    },
    ground: 0,
    bounds: BOUNDS,
    house: HOUSE,
    frame: frame.texture,
    depth: target.depthTexture,
    sun: towards,
    load: async () => {},
    resize(width, height) {
      target.setSize(width, height);
      frame.setSize(width, height);
    },
    draw(camera, hour) {
      const turn = ((hour - 6) * Math.PI) / 12;
      const up = Math.sin(turn);
      const light = T.MathUtils.smoothstep(up, -0.14, 0.22);
      towards.set(Math.cos(turn) * 0.8, up, 0.55).normalize();
      sun.position.copy(sun.target.position).addScaledVector(towards, 40);
      sun.intensity = 3.1 * T.MathUtils.smoothstep(up, 0, 0.2);
      sun.color.setRGB(1, T.MathUtils.lerp(0.66, 0.95, Math.min(1, up * 2)), T.MathUtils.lerp(0.4, 0.88, Math.min(1, up * 2)));
      sky.intensity = T.MathUtils.lerp(0.22, 1.35, light);
      glass.emissiveIntensity = 1.1 * (1 - light);
      scene.background.lerpColors(dusk, day, light);
      renderer.setRenderTarget(target);
      renderer.autoClear = true;
      renderer.render(scene, camera);
      renderer.setRenderTarget(frame);
      renderer.render(develop, screen);
    },
  };
}
