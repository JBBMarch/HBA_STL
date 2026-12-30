
declare global {
  interface Window {
    shpwrite?: any;
    Terraformer?: any;
    tokml?: any;
  }
}

async function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load script: ${url}`));
    document.head.appendChild(script);
  });
}

async function loadScriptSequentially(urls: string[]): Promise<boolean> {
  for (const url of urls) {
    try {
      await loadScript(url);
      return true;
    } catch (e) {
      console.warn(`Failed to load ${url}, trying next fallback.`);
    }
  }
  return false;
}

export async function ensureShpWrite(): Promise<boolean> {
  if (window.shpwrite) return true;
  const ok = await loadScriptSequentially([
    'https://cdn.jsdelivr.net/npm/@mapbox/shp-write@0.4.3/dist/shpwrite.js',
    'https://unpkg.com/@mapbox/shp-write@0.4.3/dist/shpwrite.js',
  ]);
  return ok && !!window.shpwrite;
}

export async function ensureTerraformerWKT(): Promise<boolean> {
  if (window.Terraformer?.WKT) return true;
  const ok1 = await loadScriptSequentially([
    'https://cdn.jsdelivr.net/npm/terraformer@1.0.12/terraformer.min.js',
    'https://unpkg.com/terraformer@1.0.12/terraformer.min.js',
  ]);
  if (!ok1) return false;
  const ok2 = await loadScriptSequentially([
    'https://cdn.jsdelivr.net/npm/terraformer-wkt-parser@1.2.1/terraformer-wkt-parser.min.js',
    'https://unpkg.com/terraformer-wkt-parser@1.2.1/terraformer-wkt-parser.min.js',
  ]);
  return ok1 && ok2 && !!window.Terraformer?.WKT;
}

export async function ensureToKml(): Promise<boolean> {
  if (window.tokml) return true;
  const ok = await loadScriptSequentially([
    'https://cdn.jsdelivr.net/npm/tokml@0.4.0/tokml.js',
    'https://unpkg.com/tokml@0.4.0/tokml.js',
  ]);
  return ok && !!window.tokml;
}
