// Club names shared by the importer and the app's /api/feed (no Node imports).
export const clubSlug = (n) => String(n || '').toLowerCase().replace(/&/g, 'and').replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// football-data club name -> the name the app uses (anything not listed is used as it is)
export const ALIASES = {
  'Dundee Utd': 'Dundee United', 'ST Mirren': 'St Mirren', 'ST Johnstone': 'St Johnstone', 'Heart Of Midlothian': 'Heart of Midlothian',
  'Inverness CT': 'Inverness Caledonian Thistle', 'Partick': 'Partick Thistle', 'Morton': 'Greenock Morton', 'Ayr Utd': 'Ayr United',
  'Hamilton Academical': 'Hamilton Academical', 'Dunfermline': 'Dunfermline Athletic', 'Newcastle': 'Newcastle United',
  'Tottenham': 'Tottenham Hotspur', 'West Ham': 'West Ham United', 'Wolves': 'Wolverhampton Wanderers', 'Brighton': 'Brighton & Hove Albion',
  'Leeds': 'Leeds United', 'Norwich': 'Norwich City', 'Leicester': 'Leicester City', 'Derby': 'Derby County', 'QPR': 'Queens Park Rangers',
  'Blackburn': 'Blackburn Rovers', 'Bolton': 'Bolton Wanderers', 'Cardiff': 'Cardiff City', 'Coventry': 'Coventry City',
  'Birmingham': 'Birmingham City', 'Charlton': 'Charlton Athletic', 'Lincoln': 'Lincoln City', 'Preston': 'Preston North End',
  'Swansea': 'Swansea City', 'West Brom': 'West Bromwich Albion', 'Luton': 'Luton Town', 'Plymouth': 'Plymouth Argyle',
  'Peterborough': 'Peterborough United', 'Sheffield Utd': 'Sheffield United', 'Wigan': 'Wigan Athletic', 'Rotherham': 'Rotherham United',
  'Wycombe': 'Wycombe Wanderers', 'Huddersfield': 'Huddersfield Town', 'Ipswich': 'Ipswich Town', 'Hull City': 'Hull City', 'Brechin': 'Brechin City',
  'Airdrie United': 'Airdrieonians', 'Queen\'s Park': 'Queen\'s Park', 'Cove Rangers': 'Cove Rangers',
};
export const slugFor = (refName) => clubSlug(ALIASES[refName] || refName);
