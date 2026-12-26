// Every colour of the site follows from a few hues. A visit draws one set and moves it a
// little, then every page keeps it. Reloading the homepage draws again. The lightness of
// text and links never changes, so they always read well.
{
  const names = ['hue', 'chroma', 'tide', 'fold', 'lean', 'vivid', 'lift']
  //              page  how vivid  water's  protein  its sheen  how vivid  lighter
  const sets = [[268,  1,         228,     268,     226,       1,         0],
                [205,  .35,       172,     205,     165,       .62,       .03],
                [205,  .35,       236,     36,      62,        .8,        .18],
                [158,  .46,       188,     350,     20,        .6,        .25]]
  let set
  const again = document.querySelector('meta[name="colours"]') && performance.getEntriesByType('navigation')[0]?.type === 'reload'
  try { set = again ? null : JSON.parse(sessionStorage.getItem('colours')) } catch {}
  if (set?.length !== names.length) {
    const nudge = Math.random() * 8 - 4
    set = sets[Math.floor(Math.random() * sets.length)].map(value => value > 9 ? value + nudge : value)
    try { sessionStorage.setItem('colours', JSON.stringify(set)) } catch {}
  }
  set.forEach((value, i) => document.documentElement.style.setProperty('--' + names[i], value))
}
