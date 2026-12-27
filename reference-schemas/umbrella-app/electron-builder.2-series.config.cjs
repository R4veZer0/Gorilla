module.exports = {
  appId: 'com.vikingstudios.auroraforgent100',
  productName: 'AuroraForge',
  copyright: 'Copyright © 2026 VikingStudios',
  directories: {
    app: 'build/runtime-staging',
    output: 'dist/installer',
    buildResources: 'installer'
  },
  extraMetadata: {
  version: process.env.AURORA_RELEASE_VERSION || '2.2.2',
    productName: 'AuroraForge'
  },
  asar: true,
  asarUnpack: ['app/tools/**'],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'app/assets/img/app-icon.ico',
    artifactName: 'AuroraForge-Setup-${version}-${arch}.${ext}',
    // Authenticode when AURORA_SIGN_CERT_FILE / AURORA_SIGN_CERT_SUBJECT is set;
    // empty otherwise so a machine without a certificate still builds.
    ...require('./scripts/sign-windows-artifact').electronBuilderSignOptions()
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'AuroraForge',
    runAfterFinish: true,
    deleteAppDataOnUninstall: false,
    include: 'installer.nsh'
  },
  publish: {
    provider: 'github',
    owner: 'davegranlet',
    repo: 'AuroraForge-FREE-Stable',
    releaseType: 'release'
  }
};
