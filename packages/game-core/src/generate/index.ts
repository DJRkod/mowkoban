// Procedural level generation (U3): seeded PRNG, route shaping, loop
// splicing for tall grass, fences, and the validator for generated levels.
// Node-only (the signature uses node:crypto); the engine stays browser-safe.
export { Prng, splitmix32 } from './prng.js';
export {
  BoardTooSmallError,
  generateLevel,
  GENERATOR_VERSION,
  InvalidDensityError,
  type GeneratedLevel,
  type GenerateOptions,
  type TileCounts,
} from './generate.js';
export {
  validateLevel,
  type ValidatableLevel,
  type ValidateOptions,
  type ValidationResult,
} from '../validate.js';
