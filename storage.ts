
import { createClient } from '@supabase/supabase-js';

export interface ProjectMetadata {
  id: string;
  name: string;
  date: string;
  source: 'cloud' | 'local';
}

// --- SUPABASE CONFIG ---
const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_KEY || '';
// Updated to match the new bucket ID provided by the user
const BUCKET_NAME = 'hba';
const TABLE_NAME = 'hba_metadata';

const supabase = (supabaseUrl && supabaseKey) 
  ? createClient(supabaseUrl, supabaseKey) 
  : null;

// --- INDEXEDDB CONFIG ---
const DB_NAME = 'ZoneWidgetDB';
const STORE_NAME = 'projects';
const DB_VERSION = 1;

const openDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
        reject(new Error("IndexedDB not supported"));
        return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (event: any) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
  });
};

const generateId = () => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    return Date.now().toString(36) + Math.random().toString(36).substr(2);
};

// --- LOCAL (INDEXEDDB) PRIMITIVES ---

const saveToIndexedDB = async (name: string, content: string, id?: string): Promise<ProjectMetadata> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const finalId = id || generateId();
    const project = {
      id: finalId,
      name,
      date: new Date().toISOString(),
      content
    };
    store.put(project);
    tx.oncomplete = () => resolve({ id: project.id, name: project.name, date: project.date, source: 'local' });
    tx.onerror = () => reject(tx.error);
  });
};

const fetchLocalMetadata = async (): Promise<ProjectMetadata[]> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.openCursor();
    const projects: ProjectMetadata[] = [];
    
    request.onsuccess = (event: any) => {
      const cursor = event.target.result;
      if (cursor) {
        const { id, name, date } = cursor.value;
        projects.push({ id, name, date, source: 'local' });
        cursor.continue();
      } else {
        projects.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        resolve(projects);
      }
    };
    request.onerror = () => reject(request.error);
  });
};

const fetchLocalContent = async (id: string): Promise<string | null> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result ? request.result.content : null);
    request.onerror = () => reject(request.error);
  });
};

const updateLocalName = async (id: string, newName: string): Promise<void> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(id);
    request.onsuccess = () => {
      const data = request.result;
      if (data) {
        data.name = newName;
        store.put(data);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
};

// --- EXPORTED FUNCTIONS ---

/**
 * Saves a project ONLY to local storage (IndexedDB).
 */
export const saveLocalProject = async (name: string, content: string): Promise<ProjectMetadata> => {
  return saveToIndexedDB(name, content);
};

/**
 * Publishes a local project to Supabase.
 * Reads content from Local DB -> Uploads to Cloud Storage -> Inserts into Cloud Metadata Table.
 */
export const publishProject = async (localId: string): Promise<void> => {
    if (!supabase) throw new Error("Supabase is not configured.");

    // 1. Get content from local
    const content = await fetchLocalContent(localId);
    if (!content) throw new Error("Could not read local file content.");
    
    // 2. Get local metadata for name
    const localMetaList = await fetchLocalMetadata();
    const meta = localMetaList.find(p => p.id === localId);
    if (!meta) throw new Error("Could not find project metadata.");

    // 3. Upload to Supabase Storage
    const fileName = `${localId}_${Date.now()}.csv`;

    const { error: uploadError } = await supabase.storage
        .from(BUCKET_NAME)
        .upload(fileName, content, {
            contentType: 'text/csv',
            upsert: false
        });

    if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`);

    // 4. Insert into Supabase Metadata
    // Using user's schema: file_name, file_url
    const { error: dbError } = await supabase
        .from(TABLE_NAME)
        .insert([
            {
                file_name: meta.name,
                created_at: new Date().toISOString(),
                file_url: fileName
            }
        ]);

    if (dbError) throw new Error(`Database insert failed: ${dbError.message}`);
};

/**
 * Returns a merged list of projects from both Local (IndexedDB) and Cloud (Supabase).
 */
export const getProjectsMetadata = async (): Promise<ProjectMetadata[]> => {
  const promises: Promise<ProjectMetadata[]>[] = [fetchLocalMetadata()];

  if (supabase) {
    const fetchCloud = async (): Promise<ProjectMetadata[]> => {
        try {
            // Using user's schema: file_name instead of name
            const { data, error } = await supabase
                .from(TABLE_NAME)
                .select('id, file_name, created_at')
                .order('created_at', { ascending: false });
            
            if (error) throw error;
            return (data || []).map((d: any) => ({
                id: d.id.toString(), // Convert int8 ID to string for UI consistency
                name: d.file_name,
                date: d.created_at,
                source: 'cloud'
            }));
        } catch (e) {
            console.warn("Supabase fetch error:", e);
            return [];
        }
    };
    promises.push(fetchCloud());
  }

  const results = await Promise.all(promises);
  // Merge and sort by date descending
  const all = results.flat().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return all;
};

/**
 * Retrieves content based on source.
 */
export const getProjectContent = async (id: string, source: 'cloud' | 'local'): Promise<string | null> => {
  if (source === 'local') {
      return fetchLocalContent(id);
  }

  if (source === 'cloud' && supabase) {
      try {
          // Get file path from metadata (file_url column)
          const { data: meta, error: metaError } = await supabase
            .from(TABLE_NAME)
            .select('file_url')
            .eq('id', id)
            .single();
          
          if (metaError || !meta) throw new Error("Cloud metadata not found");

          // Download file
          const { data, error: downloadError } = await supabase.storage
            .from(BUCKET_NAME)
            .download(meta.file_url);
          
          if (downloadError) throw downloadError;
          
          return await data.text();
      } catch (e) {
          console.error("Cloud download error:", e);
          throw e;
      }
  }

  return null;
};

/**
 * Updates project name based on source.
 */
export const updateProjectName = async (id: string, newName: string, source: 'cloud' | 'local'): Promise<void> => {
    if (source === 'local') {
        return updateLocalName(id, newName);
    }

    if (source === 'cloud' && supabase) {
        // Using user's schema: file_name
        const { error } = await supabase
            .from(TABLE_NAME)
            .update({ file_name: newName })
            .eq('id', id);
        if (error) throw error;
    }
};

/**
 * Deletes a project from the cloud (Storage + Database).
 */
export const deleteProject = async (id: string): Promise<void> => {
    if (!supabase) throw new Error("Supabase is not configured.");

    // 1. Get metadata to find the file path (to delete from bucket)
    const { data: meta, error: metaError } = await supabase
        .from(TABLE_NAME)
        .select('file_url')
        .eq('id', id)
        .single();
    
    if (metaError) {
        console.error("Error fetching metadata for delete:", metaError);
        throw metaError;
    }

    // 2. Delete from Storage Bucket
    if (meta && meta.file_url) {
        const { error: storageError } = await supabase.storage
            .from(BUCKET_NAME)
            .remove([meta.file_url]);
        
        if (storageError) {
            console.warn("Failed to delete file from bucket (proceeding to delete metadata):", storageError);
        }
    }

    // 3. Delete from Database Table
    const { error: dbError } = await supabase
        .from(TABLE_NAME)
        .delete()
        .eq('id', id);

    if (dbError) throw dbError;
};
