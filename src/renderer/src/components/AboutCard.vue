<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { AppInfo } from '@shared/types';
import { attempt, notify, reportOpen, uninstallOpen, updateOpen, updateState } from '../state';
import { words } from '../platform';
import devcatzLogo from '../assets/logos/devcatz.svg';
import dbcatzLogo from '../assets/logos/dbcatz.png';
import dialcatzLogo from '../assets/logos/dialcatz.png';
import docatzLogo from '../assets/logos/docatz.png';
import mcatzpLogo from '../assets/logos/mcatzp.svg';
import SupportCard from './SupportCard.vue';
import { REPO_URL } from '../support';

/**
 * Settings → About (Catzoid family #62; the app menu's About DialCatz opens it), laid out like DevCatz's AboutCard:
 * the app, its slogan and version, the Catzoid family, and links built from the shared site address
 * (Catzoid/shared.json `site`), so they follow dev.catzoid.tech → catzoid.com without a rebuild. GitHub points at
 * the current repo until the public one (#52). Check for Updates (#54), Report a bug / Send feedback (#65) and
 * Uninstall (#55) sit here too.
 */
const SLOGAN = 'Dial an endpoint. Hear it purr.';
const REPO = REPO_URL;
const LICENCE = { name: 'GPL-3.0', url: 'https://www.gnu.org/licenses/gpl-3.0.html' };
const api = window.dialcatz;

const info = ref<AppInfo | null>(null);
onMounted(async () => (info.value = (await attempt(() => api.appInfo())) ?? null));

/** The build, OS first: macOS Apple silicon / Intel, Windows x64 / ARM64, Linux x64 / ARM64. Only macOS names its chips. */
const arch = computed(() => {
  const i = info.value;
  if (!i) return '';
  const chip = i.platform === 'darwin' ? ({ arm64: 'Apple silicon', x64: 'Intel' } as Record<string, string>)[i.arch] : ({ arm64: 'ARM64', x64: 'x64', ia32: 'x86' } as Record<string, string>)[i.arch];
  return `${words.os} ${chip ?? i.arch}`;
});
const host = computed(() => (info.value ? new URL(info.value.site).host : ''));
const links = computed(() => {
  const site = info.value?.site;
  if (!site) return [];
  const v = info.value!.version;
  return [
    { label: 'DialCatz website', url: `${site}/dialcatz` },
    { label: 'Docs', url: `${site}/docs` },
    { label: 'DialCatz Den', url: `${site}/docs/dialcatz-den` },
    { label: "What's new", url: `${REPO}/releases/tag/v${v}` },
    { label: 'Report an issue', url: `${REPO}/issues/new` },
    { label: 'GitHub', url: REPO },
    { label: 'Third-party licences', url: 'app:licenses' }, // the list shipped inside the app; also on <site>/legal/licences
  ];
});
/** Each card opens that app's page on the site (<site>/devcatz …). */
const FAMILY: { name: string; logo: string; what: string }[] = [
  { name: 'DevCatz', logo: devcatzLogo, what: 'local dev environment' },
  { name: 'DBCatz', logo: dbcatzLogo, what: 'database viewer' },
  { name: 'DialCatz', logo: dialcatzLogo, what: 'API client' },
  { name: 'DoCatz', logo: docatzLogo, what: 'container manager' },
];
/** Not one of the apps but the link between them, so it sits apart, under the four (<site>/mcatzp). */
const MCATZP = { name: 'MCatzP', logo: mcatzpLogo, what: 'One MCP server for the whole family: your AI assistant works with every Catzoid app you have, only as far as you allow.' };

function checkUpdates() {
  updateOpen.value = true;
  if (!['available', 'downloading', 'verifying', 'downloaded'].includes(updateState.value.kind)) void api.updateCheck();
}

function copyDetails() {
  const i = info.value;
  if (!i) return;
  void api.copyText(`DialCatz ${i.version} (${arch.value})\n${words.os} ${i.os}\nElectron ${i.electron} · Chromium ${i.chrome} · Node.js ${i.node}`);
  notify('success', 'Version details copied');
}
</script>

<template>
  <div class="card">
    <div class="card-body items-center gap-5 py-8 text-center">
      <img :src="dialcatzLogo" alt="" class="size-24 drop-shadow-md" draggable="false" />
      <div class="space-y-1.5">
        <h2 class="text-2xl font-semibold tracking-tight">DialCatz</h2>
        <p class="text-sm italic opacity-70">{{ SLOGAN }}</p>
        <p class="selectable text-sm opacity-60">
          Version {{ info?.version ?? '…' }}<template v-if="arch"> · {{ arch }}</template>
        </p>
      </div>
      <div class="flex flex-wrap justify-center gap-1.5">
        <button v-for="l in links" :key="l.label" class="btn btn-ghost btn-sm" @click="api.openUrl(l.url)">{{ l.label }}</button>
      </div>
      <div class="flex flex-wrap justify-center gap-2">
        <button class="btn btn-sm" @click="checkUpdates">
          <span v-if="updateState.kind === 'checking'" class="loading loading-spinner loading-xs" /><span v-else-if="['available', 'downloaded'].includes(updateState.kind)" class="size-2 rounded-full bg-primary" />{{ ['available', 'downloading', 'verifying', 'downloaded'].includes(updateState.kind) ? 'Update available…' : 'Check for Updates' }}
        </button>
        <button class="btn btn-sm" @click="reportOpen = 'bug'">Report a bug</button>
        <button class="btn btn-sm" @click="reportOpen = 'idea'">Send feedback</button>
      </div>
      <p class="text-xs opacity-55">
        Free and open source under the
        <a class="link" @click="api.openUrl(LICENCE.url)">{{ LICENCE.name }}</a> licence.
      </p>
      <p class="text-xs opacity-55">
        ★ If DialCatz helps you, <a class="link" @click="api.openUrl(REPO)">star it on GitHub</a> and tell a friend — that is how other developers find it.
      </p>
    </div>
  </div>

  <SupportCard />

  <div class="card">
    <div class="card-body gap-3">
      <div class="flex items-center gap-2">
        <h2 class="font-semibold">Part of the Catzoid family</h2>
        <span class="flex-1" />
        <button v-if="info" class="btn btn-ghost btn-xs" @click="api.openUrl(info.site)">{{ host }}</button>
      </div>
      <ul class="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <li v-for="f in FAMILY" :key="f.name">
          <button
            type="button"
            class="flex h-full w-full items-center gap-2.5 rounded-box border border-base-300/60 bg-base-200/40 px-3 py-2 text-left transition-colors hover:border-primary/50 hover:bg-base-200 disabled:cursor-default"
            :title="info ? `${info.site}/${f.name.toLowerCase()}` : undefined"
            :disabled="!info"
            @click="api.openUrl(`${info!.site}/${f.name.toLowerCase()}`)"
          >
            <img :src="f.logo" alt="" class="size-8 shrink-0" draggable="false" />
            <span class="min-w-0">
              <span class="block text-sm font-medium leading-tight">{{ f.name }}</span>
              <span class="block text-[11px] leading-tight opacity-55">{{ f.what }}</span>
            </span>
          </button>
        </li>
      </ul>
      <div class="flex items-center gap-3 pt-1">
        <span class="label-caps shrink-0 opacity-60">Connects them all</span>
        <span class="h-px flex-1 bg-base-300/60" />
      </div>
      <button
        type="button"
        class="flex w-full items-center gap-3 rounded-box border border-base-300/60 bg-base-200/40 px-3 py-2.5 text-left transition-colors hover:border-primary/50 hover:bg-base-200 disabled:cursor-default"
        :title="info ? `${info.site}/mcatzp` : undefined"
        :disabled="!info"
        @click="api.openUrl(`${info!.site}/mcatzp`)"
      >
        <img :src="MCATZP.logo" alt="" class="size-10 shrink-0" draggable="false" />
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium leading-tight">{{ MCATZP.name }}</span>
          <span class="block text-[11px] leading-snug opacity-55">{{ MCATZP.what }}</span>
        </span>
      </button>
      <p class="text-xs opacity-55">Links follow the Catzoid site address shared by the Catzoid apps ({{ host || '…' }}).</p>
    </div>
  </div>

  <div class="card">
    <div class="card-body gap-3">
      <div class="flex items-center gap-2">
        <h2 class="font-semibold">Details</h2>
        <span class="flex-1" />
        <button class="btn btn-ghost btn-xs" :disabled="!info" @click="copyDetails">Copy</button>
      </div>
      <dl v-if="info" class="selectable grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
        <dt class="opacity-60">{{ words.os }}</dt><dd class="font-mono text-xs leading-5">{{ info.os }}</dd>
        <dt class="opacity-60">Electron</dt><dd class="font-mono text-xs leading-5">{{ info.electron }}</dd>
        <dt class="opacity-60">Chromium</dt><dd class="font-mono text-xs leading-5">{{ info.chrome }}</dd>
        <dt class="opacity-60">Node.js</dt><dd class="font-mono text-xs leading-5">{{ info.node }}</dd>
        <dt class="opacity-60">Data folder</dt><dd class="font-mono text-xs leading-5 break-all">{{ info.dataDir }}</dd>
      </dl>

    </div>
  </div>

  <div class="card border-error/25">
    <div class="card-body flex-row items-center gap-3">
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold">Uninstall DialCatz</h2>
        <p class="text-xs opacity-60">Removes DialCatz, its collections, environments, history and DialCatz Den tokens from this computer. Exports and saved responses stay.</p>
      </div>
      <button class="btn btn-sm btn-outline btn-error shrink-0" @click="uninstallOpen = true">Uninstall…</button>
    </div>
  </div>
</template>
