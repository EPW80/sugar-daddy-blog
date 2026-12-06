import { defineCliConfig } from 'sanity/cli';

const projectId = process.env.SANITY_STUDIO_PROJECT_ID || '33cvv77e';
const dataset = process.env.SANITY_STUDIO_DATASET || 'editorial';
const appId =
  process.env.SANITY_STUDIO_APP_ID ||
  (projectId === '33cvv77e' && dataset === 'editorial' ? 'j032zmf479bwo8p13w7upoiw' : undefined);

export default defineCliConfig({
  api: {
    projectId,
    dataset,
  },
  deployment: { appId, autoUpdates: true },
});
