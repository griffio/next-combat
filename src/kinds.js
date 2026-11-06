// Sprite kinds shared between the instance-list builders (scene.js, fx.js) and the WGSL sprite shader.
export const K = {
  SHADOW: 0, ATLAS: 1, ROOF: 2, SMOKE: 3, DUST: 4, DEBRIS: 5, TRACER: 6,       // alpha pass
  FIRE: 7, FLASH: 8, GLOW: 9, MUZZLE: 10, SPARK: 11, ROCKET: 12,                // additive pass
  RING: 13,                                                                     // alpha pass: a selection ring on the ground
};
// Decal kinds (drawn once into the persistent ground decal texture)
export const DK = { CRATER: 0, SCORCH: 1, TRACK: 2, DUST: 3 };
