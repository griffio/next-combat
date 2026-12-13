// Sprite kinds shared between the instance-list builders (scene.js, fx.js) and the WGSL sprite shader.
export const K = {
  SHADOW: 0, ATLAS: 1, ROOF: 2, SMOKE: 3, DUST: 4, DEBRIS: 5, TRACER: 6,       // alpha pass
  FIRE: 7, FLASH: 8, GLOW: 9, MUZZLE: 10, SPARK: 11, ROCKET: 12,                // additive pass
  FLAME_JET: 14,                                                                // additive pass
  RING: 13,                                                                     // alpha pass: a selection ring on the ground
  MATERIAL_SPRITE: 15,                                                          // alpha pass: standalone prop in the material array
  GROUND_DETAIL: 16, SCENERY_PROP: 17,                                          // alpha pass: procedural ground cover and props
  LIT_ATLAS: 18,                                                                 // alpha pass: atlas with directional local lighting
};
// Decal kinds (drawn once into the persistent ground decal texture)
export const DK = { CRATER: 0, SCORCH: 1, TRACK: 2, DUST: 3 };
