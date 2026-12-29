// Are these two backups a sensible before / after pair? Pure: works on the
// `info` of two opened backups, so the screen can check before comparing.

const productName = (info) => info.product.replace(/ \(.*\)/, "");

function compareRevisions(a, b) {
  const [x, y] = [a, b].map((s) => String(s).split(".").map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

/**
 * @param before info of the backup taken before the upgrade (openBackup().info)
 * @param after info of the backup taken after it
 * @returns {{refuse: string|null, warnings: string[], differentServers: boolean}}
 */
export function checkPair(before, after) {
  if (["serverName", "backupTime", "dbSize", "dbHash"].every((k) => before[k] === after[k]))
    return {
      refuse: "The same backup was chosen twice. Choose the backup taken before the upgrade and the one taken after it.",
      warnings: [],
      differentServers: false,
    };
  const warnings = [];
  // The marker writes both a folder below Servers and an underscore in a name as "_": "West_AS1" can be "AS1".
  const [x, y] = [before.serverName, after.serverName];
  const differentServers = !!x && !!y && x !== y && !x.endsWith(`_${y}`) && !y.endsWith(`_${x}`);
  if (differentServers)
    warnings.push(
      `The server names differ (${before.serverName} and ${after.serverName}). Check that both backups are of the same server.`,
    );
  const versions = before.revision && after.revision ? compareRevisions(before.revision, after.revision) : null;
  if (versions > 0)
    warnings.push(
      `The "before" backup (${before.revision}) is newer than the "after" backup (${after.revision}). Were they chosen the wrong way round?`,
    );
  else if (before.backupTime && after.backupTime && before.backupTime > after.backupTime)
    warnings.push(
      `The "before" backup (${before.backupTime}) was taken after the "after" backup (${after.backupTime}). Were they chosen the wrong way round?`,
    );
  if (versions === 0) warnings.push(`Both backups have the same version (${before.revision}): there was no upgrade between them.`);
  else if (before.product === after.product && before.product !== "Unknown")
    warnings.push(`Both backups are ${productName(before)}. The check list is made for an upgrade from SBO to EBO.`);
  return { refuse: null, warnings, differentServers };
}

/**
 * Where files handed over together go: two are before and after; one fills the free side, "before" first.
 * @param {Array} files
 * @param {{old?: any, new?: any}} loaded what each side holds now
 */
export function placeFiles(files, loaded) {
  if (files.length > 1) return { old: files[0], new: files[1] };
  if (!files.length) return {};
  return loaded.old ? { new: files[0] } : { old: files[0] };
}
