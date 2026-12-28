/* Shared pod UI package — 100% of the visual surface, identical in
   DroidPod, WinPod and BrowserPod. Tokens, components, copy, states
   and spacing live here and only here; a pod repo copies src/shared/
   byte-for-byte and writes only src/platform/ (transport, native
   bridge, permissions) plus its App wiring (which checks/extras it
   passes to PodShell). Nothing in shared/ may import platform code. */
export { default as PodShell, agentSetupPrompt, agentFirstPrompt, agentPromptHint } from './PodShell';
export type { PodShellProps, PodClient, PodToggleRow, PodCheck, PodAgentPrompt } from './PodShell';
export { default as Button } from './components/core/Button';
export { default as Input } from './components/core/Input';
export { default as Toggle } from './components/core/Toggle';
export { default as SegmentedTab } from './components/core/SegmentedTab';
export { Expand, ExpandFlex, ExpandX, Morph, MorphListItem, MorphSection, MorphSwap, morphLayoutTransition } from './MorphLayout';
export * from './theme';
