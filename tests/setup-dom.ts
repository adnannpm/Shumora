// Testing Library's one-second default deadline assumes an idle machine. Resolving a role
// query in jsdom reads the computed style of every candidate and its ancestors, which on a
// shared CI runner costs seconds per query — "Unable to find role=" then reports runner
// speed instead of behaviour. Give the DOM room to settle before a query is called missing.
// Node-environment files (release and workflow checks) have no DOM and keep the defaults.
if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/react')
  configure({ asyncUtilTimeout: 10_000 })
}

export {}
