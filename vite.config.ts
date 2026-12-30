import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load env file based on `mode` in the current working directory.
  // Set the third parameter to '' to load all env regardless of the `VITE_` prefix.
  const env = loadEnv(mode, (process as any).cwd(), '');
  return {
    plugins: [react()],
    define: {
      // Maps process.env.API_KEY to the build-time environment variable
      'process.env.API_KEY': JSON.stringify(env.API_KEY),
      'process.env.SUPABASE_URL': JSON.stringify("https://stmpmuebyypmhwdiumqh.supabase.co"),
      'process.env.SUPABASE_KEY': JSON.stringify("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN0bXBtdWVieXlwbWh3ZGl1bXFoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQxNzIzNjIsImV4cCI6MjA3OTc0ODM2Mn0.lMAh3CPOn3Zatv_LxaP0c_zxbgmltZoa2ykt0uGA5Rg")
    }
  };
});