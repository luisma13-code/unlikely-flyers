// Words that can't be in a name on the leaderboard. They are rude or hateful, so be warned before you read on.
// To block another one, add it here in lower case, without accents. Names already on the board are checked again too.

// Refused wherever they appear, even inside a longer word.
export const ANYWHERE = `
  asshole bitch blowjob bullshit cunt dickhead dildo faggot fuck hitler jizz kike motherfuck nigga nigger
  pornhub shithead shitty slut tranny wanker whore
  cabron chingad culero gilipollas maricon mierda pendej
`.trim().split(/\s+/);

// Refused only as a word of their own, because they also hide in ordinary names: Harshit, Hitchcock, Nazir, Vergara.
export const ALONE = `
  anal anus arse ass bastard boob boobs chink cock cum fag gook handjob heil kkk nazi paedo paki pedo penis piss
  porn porno pussy rape rapist retard sex shit spic tit tits twat vagina wank
  chinga cono culo joder puta puto verga
`.trim().split(/\s+/);

// Ordinary words that happen to contain one from the first list.
export const FINE = ['scunthorpe'];
