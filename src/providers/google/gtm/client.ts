import type { AuthClient } from 'google-auth-library';
import type { Resource } from '../../../core/resource.js';
import { forgetManaged, recordManaged, stateKey, type StateFile } from '../../../core/state.js';
import { GtmApiError, extractApiStatus } from './errors.js';
import { buildOwnershipNotes, extractUserNotes, parseOwnershipNotes } from './ownership.js';

const BASE_URL = 'https://www.googleapis.com/tagmanager/v2';

export interface GtmWorkspaceRef {
  accountId: string;
  containerId: string;
  workspaceId: string;
}

/** A GTM container version, as returned by `create_version`, `versions.list`, and `versions/live`. */
export interface GtmVersionRef {
  containerVersionId: string;
  name?: string;
  notes?: string;
}

/**
 * `scope` is where a kind's collection hangs: everything a workspace can stage lives under the
 * workspace, but an environment is container-level and has no workspace draft, so it is written
 * live. `ownershipField` is the free-text field the ownership stamp goes into; environments have no
 * `notes`, and their `description` is the only writable text on the object (both confirmed live
 * 2026-09-07 against the sandbox container).
 */
const KINDS = {
  folder: { collection: 'folders', field: 'folder', idField: 'folderId', type: 'gtm.folder', scope: 'workspace', ownershipField: 'notes' },
  variable: { collection: 'variables', field: 'variable', idField: 'variableId', type: 'gtm.variable', scope: 'workspace', ownershipField: 'notes' },
  trigger: { collection: 'triggers', field: 'trigger', idField: 'triggerId', type: 'gtm.trigger', scope: 'workspace', ownershipField: 'notes' },
  tag: { collection: 'tags', field: 'tag', idField: 'tagId', type: 'gtm.tag', scope: 'workspace', ownershipField: 'notes' },
  environment: { collection: 'environments', field: 'environment', idField: 'environmentId', type: 'gtm.environment', scope: 'container', ownershipField: 'description' },
} as const;

export type GtmKind = keyof typeof KINDS;

/** GTM's own id field name for a kind's objects (`folderId`/`variableId`/`triggerId`/`tagId`/`environmentId`). */
export function gtmIdField(kind: GtmKind): 'folderId' | 'variableId' | 'triggerId' | 'tagId' | 'environmentId' {
  return KINDS[kind].idField;
}

/** A GTM API variable/trigger/tag/environment payload, as GTM itself represents it. */
export type GtmObject = Record<string, unknown> & { notes?: string; description?: string };

/** A GTM account's record of one user's access: account level plus one entry per container. */
export interface GtmUserPermission {
  path?: string;
  accountId?: string;
  emailAddress?: string;
  accountAccess?: { permission?: string };
  containerAccess?: Array<{ containerId: string; permission: string }>;
}

/** A community-gallery template as GTM returns it. `templateData` is left out: nothing here reads it. */
export interface GtmTemplate {
  templateId?: string;
  path?: string;
  /** GTM's display name of the template, not the config key. */
  name?: string;
  galleryReference?: {
    host?: string;
    owner?: string;
    repository?: string;
    version?: string;
    galleryTemplateId?: string;
  };
}

/** Where a gallery template comes from: `gtm.templates.<key>.gallery`. */
export interface GalleryRef {
  owner: string;
  repository: string;
  version: string;
}

type GtmListResponse = Record<string, unknown> & { nextPageToken?: string };

/**
 * Resolves the workspace id to operate on: the configured `workspace` — matched against either
 * a workspace id or its display name (`init`/docs suggest a name like "Default Workspace", GTM's
 * own id field is what the API actually needs) — or the container's first workspace if
 * unconfigured.
 */
export async function resolveWorkspaceId(
  auth: AuthClient,
  accountId: string,
  containerId: string,
  workspace?: string,
): Promise<string> {
  let list: Array<{ workspaceId: string; name?: string }>;
  try {
    const response = await auth.request<{ workspace?: Array<{ workspaceId: string; name?: string }> }>({
      url: `${BASE_URL}/accounts/${accountId}/containers/${containerId}/workspaces`,
    });
    list = response.data.workspace ?? [];
  } catch (error) {
    throw new GtmApiError('resolve workspace for', containerId, extractApiStatus(error), { cause: error });
  }
  if (!workspace) {
    const first = list[0];
    if (!first) throw new GtmApiError('resolve default workspace for', containerId, 'NOT_FOUND');
    return first.workspaceId;
  }
  const match = list.find((w) => w.workspaceId === workspace || w.name === workspace);
  if (!match) {
    const available = list.map((w) => `${w.workspaceId} (${w.name ?? 'unnamed'})`).join(', ') || 'none';
    throw new Error(
      `google.gtm.workspace is set to "${workspace}", which matches neither a workspace id nor a display name ` +
        `in container ${containerId}. Available workspaces: ${available}.`,
    );
  }
  return match.workspaceId;
}

export class GtmClient {
  constructor(
    private readonly auth: AuthClient,
    private readonly ref: GtmWorkspaceRef,
  ) {}

  private collectionUrl(kind: GtmKind): string {
    const { accountId, containerId, workspaceId } = this.ref;
    const container = `${BASE_URL}/accounts/${accountId}/containers/${containerId}`;
    return KINDS[kind].scope === 'container'
      ? `${container}/${KINDS[kind].collection}`
      : `${container}/workspaces/${workspaceId}/${KINDS[kind].collection}`;
  }

  /** The free-text field this kind stamps ownership into. */
  private ownershipTextOf(kind: GtmKind, object: GtmObject): string | undefined {
    return object[KINDS[kind].ownershipField] as string | undefined;
  }

  /**
   * Raw remote objects (managed and unmanaged) for one kind, following
   * `nextPageToken` to the end. A partial listing would look to `diff` like
   * resources that do not exist remotely, and `apply` would create duplicates.
   */
  async list(kind: GtmKind): Promise<GtmObject[]> {
    const objects: GtmObject[] = [];
    let pageToken: string | undefined;
    try {
      do {
        const response = await this.auth.request<GtmListResponse>({
          url: this.collectionUrl(kind),
          params: pageToken ? { pageToken } : undefined,
        });
        objects.push(...((response.data[KINDS[kind].field] as GtmObject[] | undefined) ?? []));
        pageToken = response.data.nextPageToken;
      } while (pageToken);
    } catch (error) {
      throw new GtmApiError(`list ${kind}s`, this.ref.containerId, extractApiStatus(error), { cause: error });
    }
    return objects;
  }

  /** Remote state filtered to resources this tool owns, as the generic Resource model. */
  async listManaged(kind: GtmKind): Promise<Resource[]> {
    const objects = await this.list(kind);
    const resources: Resource[] = [];
    for (const object of objects) {
      const ownership = parseOwnershipNotes(this.ownershipTextOf(kind, object));
      if (!ownership) continue;
      const desiredState = ownership.protected ? { ...object, __protected: true } : object;
      resources.push({ id: ownership.resourceId, type: KINDS[kind].type, provider: 'google', desiredState });
    }
    return resources;
  }

  /** Creates a GTM object, stamping it with ownership metadata for `resourceId`. */
  async create(kind: GtmKind, resourceId: string, payload: GtmObject, isProtected?: boolean): Promise<GtmObject> {
    const field = KINDS[kind].ownershipField;
    const body = { ...payload, [field]: buildOwnershipNotes(resourceId, isProtected, this.ownershipTextOf(kind, payload)) };
    try {
      const response = await this.auth.request<GtmObject>({ url: this.collectionUrl(kind), method: 'POST', data: body });
      return response.data;
    } catch (error) {
      throw new GtmApiError(`create ${kind}`, resourceId, extractApiStatus(error), { cause: error });
    }
  }

  /**
   * Updates an existing GTM object by its GTM-assigned id, preserving ownership metadata and
   * any hand-written notes already on the remote object — `payload` never carries `notes` (the
   * mapping layer doesn't map that field), so without `existingNotes` this would silently
   * replace a user's note with just the ownership stamp.
   */
  async update(
    kind: GtmKind,
    resourceId: string,
    gtmId: string,
    payload: GtmObject,
    isProtected?: boolean,
    existingNotes?: string,
  ): Promise<GtmObject> {
    const field = KINDS[kind].ownershipField;
    const userNotes = this.ownershipTextOf(kind, payload) ?? extractUserNotes(existingNotes);
    const body = { ...payload, [field]: buildOwnershipNotes(resourceId, isProtected, userNotes) };
    try {
      const response = await this.auth.request<GtmObject>({
        url: `${this.collectionUrl(kind)}/${gtmId}`,
        method: 'PUT',
        data: body,
      });
      return response.data;
    } catch (error) {
      throw new GtmApiError(`update ${kind}`, resourceId, extractApiStatus(error), { cause: error });
    }
  }

  async delete(kind: GtmKind, resourceId: string, gtmId: string): Promise<void> {
    try {
      await this.auth.request({ url: `${this.collectionUrl(kind)}/${gtmId}`, method: 'DELETE' });
    } catch (error) {
      throw new GtmApiError(`delete ${kind}`, resourceId, extractApiStatus(error), { cause: error });
    }
  }

  private templatesUrl(): string {
    const { accountId, containerId, workspaceId } = this.ref;
    return `${BASE_URL}/accounts/${accountId}/containers/${containerId}/workspaces/${workspaceId}/templates`;
  }

  /**
   * State-file key for a gallery template. A template has no `notes` to carry an ownership stamp,
   * so it is tracked in state by `templateId`, which stays the same when GTM replaces the workspace
   * on a new version; its `path` names the workspace and would not.
   */
  templateStateKey(key: string): string {
    return stateKey('google', 'gtm.template', this.ref.containerId, key);
  }

  /**
   * The templateIds recorded for a key, space-separated in its state value. Two workspaces of one
   * container each import their own instance of a template, so one key can own several ids.
   */
  templateIdsOf(state: StateFile, key: string): string[] {
    return (state.resources[this.templateStateKey(key)] ?? '').split(' ').filter(Boolean);
  }

  /** Adds a templateId to a key's state value, keeping the ids other workspaces imported. */
  withTemplateId(state: StateFile, key: string, templateId: string): StateFile {
    const ids = this.templateIdsOf(state, key).filter((id) => id !== templateId);
    return recordManaged(state, this.templateStateKey(key), [...ids, templateId].join(' '));
  }

  /** Removes one templateId; the key is forgotten once no workspace holds an instance. */
  // shortcut: an id deleted in another workspace's UI stays recorded, which is harmless; prune it if state grows.
  withoutTemplateId(state: StateFile, key: string, templateId: string): StateFile {
    const ids = this.templateIdsOf(state, key).filter((id) => id !== templateId);
    const stateKeyForKey = this.templateStateKey(key);
    return ids.length > 0 ? recordManaged(state, stateKeyForKey, ids.join(' ')) : forgetManaged(state, stateKeyForKey);
  }

  /** Every template in the workspace, paged to the end. */
  async listTemplates(): Promise<GtmTemplate[]> {
    const templates: GtmTemplate[] = [];
    let pageToken: string | undefined;
    try {
      do {
        const response = await this.auth.request<{ template?: GtmTemplate[]; nextPageToken?: string }>({
          url: this.templatesUrl(),
          params: pageToken ? { pageToken } : undefined,
        });
        templates.push(...(response.data.template ?? []));
        pageToken = response.data.nextPageToken;
      } while (pageToken);
    } catch (error) {
      throw new GtmApiError('list templates', this.ref.containerId, extractApiStatus(error), { cause: error });
    }
    return templates;
  }

  /**
   * Templates whose `templateId` state records, as Resources keyed by config key. A template nobody
   * recorded is never returned, so `plan` never offers to delete it. A recorded id that is no longer
   * listed is skipped, which plans a create.
   */
  async listManagedTemplates(state: StateFile): Promise<Resource[]> {
    const resources: Resource[] = [];
    for (const template of await this.listTemplates()) {
      if (!template.templateId) continue;
      const prefix = this.templateStateKey('');
      const owner = Object.entries(state.resources).find(
        ([stateEntry, ids]) => stateEntry.startsWith(prefix) && ids.split(' ').includes(template.templateId!),
      );
      if (!owner) continue;
      const key = owner[0].slice(prefix.length);
      resources.push({ id: key, type: 'gtm.template', provider: 'google', desiredState: template });
    }
    return resources;
  }

  /**
   * Imports a community-gallery template. Each call creates a new template, even for a sha already
   * imported, so `apply` calls it only for a key state does not track yet.
   */
  async importTemplateFromGallery(key: string, gallery: GalleryRef): Promise<GtmTemplate> {
    try {
      const response = await this.auth.request<GtmTemplate>({
        url: `${this.templatesUrl()}:import_from_gallery`,
        method: 'POST',
        params: {
          galleryOwner: gallery.owner,
          galleryRepository: gallery.repository,
          gallerySha: gallery.version,
          acknowledgePermissions: true,
        },
      });
      return response.data;
    } catch (error) {
      const status = extractApiStatus(error);
      const httpStatus = (error as { response?: { status?: number } } | null)?.response?.status;
      if (status === 'NOT_FOUND' || httpStatus === 404) {
        throw new Error(
          `Unable to import template "${key}" from github.com/${gallery.owner}/${gallery.repository} at ${gallery.version}: ` +
            'GTM answered "Not found or permission denied". The gallery only imports a version listed in the ' +
            "repository's metadata.yaml, so check that the repository exists and that this sha is one of the versions listed there.",
          { cause: error },
        );
      }
      throw new GtmApiError('import template', key, status, { cause: error });
    }
  }

  /** `path` is the template's own `path` as listed in the current workspace. */
  async deleteTemplate(key: string, path: string): Promise<void> {
    try {
      await this.auth.request({ url: `${BASE_URL}/${path}`, method: 'DELETE' });
    } catch (error) {
      throw new GtmApiError('delete template', key, extractApiStatus(error), { cause: error });
    }
  }

  private userPermissionsUrl(): string {
    return `${BASE_URL}/accounts/${this.ref.accountId}/user_permissions`;
  }

  /** Every user on the account, in one paged listing, so `plan` costs one call however many users `access:` lists. */
  async listUserPermissions(): Promise<GtmUserPermission[]> {
    const permissions: GtmUserPermission[] = [];
    let pageToken: string | undefined;
    try {
      do {
        const response = await this.auth.request<{ userPermission?: GtmUserPermission[]; nextPageToken?: string }>({
          url: this.userPermissionsUrl(),
          params: pageToken ? { pageToken } : undefined,
        });
        permissions.push(...(response.data.userPermission ?? []));
        pageToken = response.data.nextPageToken;
      } while (pageToken);
    } catch (error) {
      throw new GtmApiError('list user permissions for account', this.ref.accountId, extractApiStatus(error), { cause: error });
    }
    return permissions;
  }

  /** `path` is the UserPermission's own `path`, e.g. `accounts/1/user_permissions/2`. */
  async getUserPermission(path: string, email: string): Promise<GtmUserPermission> {
    try {
      return (await this.auth.request<GtmUserPermission>({ url: `${BASE_URL}/${path}` })).data;
    } catch (error) {
      throw new GtmApiError('read the user permission of', email, extractApiStatus(error), { cause: error });
    }
  }

  async createUserPermission(permission: GtmUserPermission): Promise<GtmUserPermission> {
    try {
      return (await this.auth.request<GtmUserPermission>({ url: this.userPermissionsUrl(), method: 'POST', data: permission })).data;
    } catch (error) {
      throw new GtmApiError('grant container access to', permission.emailAddress ?? '', extractApiStatus(error), { cause: error });
    }
  }

  /** Replaces the whole UserPermission: the caller sends every container entry back, not only the one it changes. */
  async updateUserPermission(path: string, permission: GtmUserPermission): Promise<GtmUserPermission> {
    try {
      return (await this.auth.request<GtmUserPermission>({ url: `${BASE_URL}/${path}`, method: 'PUT', data: permission })).data;
    } catch (error) {
      throw new GtmApiError('update the container access of', permission.emailAddress ?? path, extractApiStatus(error), { cause: error });
    }
  }

  private builtInVariablesUrl(): string {
    const { accountId, containerId, workspaceId } = this.ref;
    return `${BASE_URL}/accounts/${accountId}/containers/${containerId}/workspaces/${workspaceId}/built_in_variables`;
  }

  /** API `type` values currently enabled in this workspace. */
  async listEnabledBuiltInVariables(): Promise<string[]> {
    try {
      const response = await this.auth.request<{ builtInVariable?: Array<{ type: string }> }>({
        url: this.builtInVariablesUrl(),
      });
      return (response.data.builtInVariable ?? []).map((v) => v.type);
    } catch (error) {
      throw new GtmApiError('list built-in variables for', this.ref.containerId, extractApiStatus(error), { cause: error });
    }
  }

  /** Enables one or more built-in variables by their API `type`. Idempotent — already-enabled types are a no-op. */
  async enableBuiltInVariables(types: string[]): Promise<void> {
    if (types.length === 0) return;
    try {
      await this.auth.request({
        url: this.builtInVariablesUrl(),
        method: 'POST',
        params: types.map((type) => ['type', type]),
      });
    } catch (error) {
      throw new GtmApiError('enable built-in variables for', this.ref.containerId, extractApiStatus(error), { cause: error });
    }
  }

  /** Creates a container version from this workspace's current state. Does not publish it. */
  async createVersion(name: string, notes: string): Promise<GtmVersionRef> {
    const { accountId, containerId, workspaceId } = this.ref;
    try {
      const response = await this.auth.request<{ containerVersion?: GtmVersionRef; compilerError?: boolean }>({
        url: `${BASE_URL}/accounts/${accountId}/containers/${containerId}/workspaces/${workspaceId}:create_version`,
        method: 'POST',
        data: { name, notes },
      });
      if (response.data.compilerError) throw new GtmApiError('create version for', containerId, 'COMPILER_ERROR');
      if (!response.data.containerVersion) throw new GtmApiError('create version for', containerId, 'EMPTY_RESPONSE');
      return response.data.containerVersion;
    } catch (error) {
      if (error instanceof GtmApiError) throw error;
      throw new GtmApiError('create version for', containerId, extractApiStatus(error), { cause: error });
    }
  }

  /**
   * True if this workspace has diverged from the container in a way GTM can't auto-merge,
   * typically a human editing the same workspace through the UI. `apply` checks this before
   * writing so it refuses to proceed rather than silently overwriting those edits.
   */
  async hasSyncConflicts(): Promise<boolean> {
    const { accountId, containerId, workspaceId } = this.ref;
    try {
      const response = await this.auth.request<{ mergeConflict?: unknown[]; syncStatus?: { mergeConflict?: boolean } }>({
        url: `${BASE_URL}/accounts/${accountId}/containers/${containerId}/workspaces/${workspaceId}:sync`,
        method: 'POST',
      });
      return Boolean(response.data.syncStatus?.mergeConflict) || Boolean(response.data.mergeConflict?.length);
    } catch (error) {
      throw new GtmApiError('sync workspace for', containerId, extractApiStatus(error), { cause: error });
    }
  }

  /** Publishes an already-created container version, making it live. */
  async publishVersion(containerVersionId: string): Promise<void> {
    const { accountId, containerId } = this.ref;
    try {
      await this.auth.request({
        url: `${BASE_URL}/accounts/${accountId}/containers/${containerId}/versions/${containerVersionId}:publish`,
        method: 'POST',
      });
    } catch (error) {
      throw new GtmApiError('publish version', containerVersionId, extractApiStatus(error), { cause: error });
    }
  }

  /** All container versions, in the order the API returns them. */
  async listVersions(): Promise<GtmVersionRef[]> {
    const { accountId, containerId } = this.ref;
    try {
      const response = await this.auth.request<{ containerVersionHeader?: GtmVersionRef[] }>({
        url: `${BASE_URL}/accounts/${accountId}/containers/${containerId}/versions`,
      });
      return response.data.containerVersionHeader ?? [];
    } catch (error) {
      throw new GtmApiError('list versions for', containerId, extractApiStatus(error), { cause: error });
    }
  }

  /** The container's currently published version, or `null` if nothing has ever been published. */
  async liveVersion(): Promise<GtmVersionRef | null> {
    const { accountId, containerId } = this.ref;
    try {
      const response = await this.auth.request<GtmVersionRef>({
        url: `${BASE_URL}/accounts/${accountId}/containers/${containerId}/versions/live`,
      });
      return response.data;
    } catch (error) {
      if (extractApiStatus(error) === 'NOT_FOUND') return null;
      throw new GtmApiError('resolve the live version for', containerId, extractApiStatus(error), { cause: error });
    }
  }
}
