import { ipcMain } from 'electron';
import {
  backupConfig,
  readConfig,
  removeProfiles,
  removeSsoSession,
  upsertProfile,
  upsertSsoSession,
} from '../aws/config-file';
import { invalidateCredentialsCache } from '../aws/credentials';
import { signOut as signOutSsoSession } from '../aws/sso-device';
import { forgetProfiles } from './sso';
import { stopTunnelsForProfiles } from './tunnels';
import type { Profile, RemoveSsoSessionResult, SsoSessionConfig } from '@shared/types';

/**
 * Remove profiles and everything that hangs off them: cached short-term
 * credentials, aliases, in-memory sessions and running tunnels.
 */
async function removeProfilesAndCleanup(names: string[], opts: { backup: boolean }): Promise<void> {
  if (names.length === 0) return;
  if (opts.backup) await backupConfig();
  stopTunnelsForProfiles(names);
  await removeProfiles(names);
  forgetProfiles(names);
}

export function registerProfileHandlers(): void {
  ipcMain.handle('profiles:list', async () => {
    try {
      return await readConfig();
    } catch (err) {
      console.error('[ipc profiles:list]', err);
      throw err;
    }
  });

  ipcMain.handle('profiles:addSsoSession', async (_evt, session: SsoSessionConfig) => {
    try {
      await upsertSsoSession(session);
    } catch (err) {
      console.error('[ipc profiles:addSsoSession]', err);
      throw err;
    }
  });

  ipcMain.handle('profiles:upsert', async (_evt, profile: Profile) => {
    try {
      await upsertProfile(profile);
    } catch (err) {
      console.error('[ipc profiles:upsert]', err);
      throw err;
    }
  });

  ipcMain.handle('profiles:remove', async (_evt, name: string) => {
    try {
      await removeProfilesAndCleanup([name], { backup: false });
    } catch (err) {
      console.error('[ipc profiles:remove]', err);
      throw err;
    }
  });

  ipcMain.handle('profiles:removeMany', async (_evt, names: string[]) => {
    try {
      await removeProfilesAndCleanup(names, { backup: true });
    } catch (err) {
      console.error('[ipc profiles:removeMany]', err);
      throw err;
    }
  });

  ipcMain.handle(
    'profiles:removeSsoSession',
    async (_evt, name: string, opts?: { removeProfiles?: boolean }): Promise<RemoveSsoSessionResult> => {
      try {
        const removeLinked = !!opts?.removeProfiles;
        if (removeLinked) {
          // Stop tunnels while their profiles still resolve.
          const { profiles } = await readConfig();
          stopTunnelsForProfiles(profiles.filter((p) => p.ssoSession === name).map((p) => p.name));
        }
        const linked = await removeSsoSession(name, { removeProfiles: removeLinked });
        if (removeLinked) {
          forgetProfiles(linked);
        } else {
          // Kept profiles can no longer refresh through SSO; drop memoised creds.
          for (const p of linked) invalidateCredentialsCache(p);
        }
        // The session's token in ~/.aws/sso/cache is useless without its config block.
        await signOutSsoSession(name);
        return removeLinked
          ? { removedProfiles: linked, keptProfiles: [] }
          : { removedProfiles: [], keptProfiles: linked };
      } catch (err) {
        console.error('[ipc profiles:removeSsoSession]', err);
        throw err;
      }
    },
  );
}
