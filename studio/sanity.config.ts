import { visionTool } from '@sanity/vision';
import { defineConfig } from 'sanity';
import { structureTool } from 'sanity/structure';
import { schemaTypes } from './schemaTypes';

export default defineConfig({
  name: 'default',
  title: 'Sugar Daddy Editorial',
  projectId: process.env.SANITY_STUDIO_PROJECT_ID || '33cvv77e',
  dataset: process.env.SANITY_STUDIO_DATASET || 'editorial',
  plugins: [structureTool(), visionTool()],
  schema: { types: schemaTypes },
});
