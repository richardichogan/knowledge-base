import { FlatCompat } from '@eslint/eslintrc';
import js from '@eslint/js';
import legacyConfig from './.eslintrc.cjs';

const compat = new FlatCompat({
  baseDirectory: import.meta.dirname,
  recommendedConfig: js.configs.recommended,
});

export default compat.config(legacyConfig);
