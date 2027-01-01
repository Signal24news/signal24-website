/**
 * Builds the "Sources" list shown at the end of a story from the external
 * links in its body. Nothing to fill in the CMS: every outside link counts.
 */

const OUTLETS: Record<string, string> = {
  'reuters.com': 'Reuters',
  'apnews.com': 'Associated Press',
  'afp.com': 'AFP',
  'bbc.com': 'BBC',
  'bbc.co.uk': 'BBC',
  'aljazeera.com': 'Al Jazeera',
  'aa.com.tr': 'Anadolu Agency',
  'arabnews.com': 'Arab News',
  'arabnews.pk': 'Arab News Pakistan',
  'voanews.com': 'Voice of America',
  'timesofisrael.com': 'The Times of Israel',
  'tribuneindia.com': 'The Tribune',
  'tribune.com.pk': 'The Express Tribune',
  'dawn.com': 'Dawn',
  'thenews.com.pk': 'The News',
  'geo.tv': 'Geo News',
  'arynews.tv': 'ARY News',
  'samaa.tv': 'Samaa TV',
  'aaj.tv': 'Aaj News',
  'dailypakistan.com.pk': 'Daily Pakistan',
  'abc.net.au': 'ABC News (Australia)',
  'abcnews.com': 'ABC News',
  'abcnews.go.com': 'ABC News',
  'cnn.com': 'CNN',
  'nbcnews.com': 'NBC News',
  'npr.org': 'NPR',
  'nytimes.com': 'The New York Times',
  'washingtonpost.com': 'The Washington Post',
  'theguardian.com': 'The Guardian',
  'ft.com': 'Financial Times',
  'bloomberg.com': 'Bloomberg',
  'bgov.com': 'Bloomberg Government',
  'cnbc.com': 'CNBC',
  'politifact.com': 'PolitiFact',
  'natesilver.net': 'Silver Bulletin',
  'britannica.com': 'Britannica',
  'yahoo.com': 'Yahoo News',
  'al-monitor.com': 'Al-Monitor',
  'engineeringnews.co.za': 'Engineering News',
  'anewz.tv': 'AnewZ',
  'freepressjournal.in': 'Free Press Journal',
  'espncricinfo.com': 'ESPNcricinfo',
  'cricinfo.com': 'ESPNcricinfo',
  'icc-cricket.com': 'ICC',
  'pcb.com.pk': 'Pakistan Cricket Board',
  'gulfnews.com': 'Gulf News',
  'thenationalnews.com': 'The National',
  'axios.com': 'Axios',
  'politico.com': 'Politico',
  'whitehouse.gov': 'The White House',
  'state.gov': 'US State Department',
  'mofa.gov.pk': 'Pakistan Foreign Office',
  'un.org': 'United Nations',
  'imf.org': 'IMF',
  'worldbank.org': 'World Bank',
  'iranintl.com': 'Iran International',
  'tasnimnews.ir': 'Tasnim News Agency',
  'bernama.com': 'Bernama',
  'freemalaysiatoday.com': 'Free Malaysia Today',
  'scmp.com': 'South China Morning Post',
  'malaysiakini.com': 'Malaysiakini',
  'malaymail.com': 'Malay Mail',
  'channelnewsasia.com': 'CNA',
  'nst.com.my': 'New Straits Times',
  'thestar.com.my': 'The Star',
  'theborneopost.com': 'The Borneo Post',
  'zaobao.com.sg': 'Lianhe Zaobao',
  'mediaselangor.com': 'Media Selangor',
  'scoop.my': 'Scoop',
  'kaohooninternational.com': 'Kaohoon International',
  'indiatoday.in': 'India Today',
  'yna.co.kr': 'Yonhap News Agency',
  'thehindu.com': 'The Hindu',
  'moneyweb.co.za': 'Moneyweb',
  'pbs.org': 'PBS NewsHour',
  'house.gov': 'US House of Representatives',
  'govinfo.gov': 'US Government Publishing Office',
  'independent.co.uk': 'The Independent',
  'avclub.com': 'The A.V. Club',
  'rottentomatoes.com': 'Rotten Tomatoes',
  'anthropic.com': 'Anthropic',
  'thenextweb.com': 'TNW',
  'resultsense.com': 'ResultSense',
  'arabtimesonline.com': 'Arab Times',
  'iloveqatar.net': 'ILoveQatar',
  'alarabiya.net': 'Al Arabiya',
  'news.cn': 'Xinhua',
  'nprillinois.org': 'NPR Illinois / AP',
  'spaceflightnow.com': 'Spaceflight Now',
  'teslarati.com': 'Teslarati',
  'ukmto.org': 'UKMTO / JMIC',
  'qz.com': 'Quartz',
  'pakistantoday.com.pk': 'Pakistan Today',
  'straitstimes.com': 'The Straits Times',
  'bordermail.com.au': 'The Border Mail',
  'khaama.com': 'Khaama Press',
  'x.com': 'X (Official Statements)',
  'kyivindependent.com': 'The Kyiv Independent',
  'cbsnews.com': 'CBS News',
  'cbc.ca': 'CBC News',
  'oscars.org': 'Academy of Motion Picture Arts and Sciences',
  'rferl.org': 'RFE/RL',
  'gulftoday.ae': 'Gulf Today',
  'armradio.am': 'Public Radio of Armenia',
  'thenewregion.com': 'The New Region',
  'humenglish.com': 'Hum English',
  'turkiyetoday.com': 'Türkiye Today',
  'deccanchronicle.com': 'Deccan Chronicle',
  'nationalheraldindia.com': 'National Herald',
  'cp24.com': 'CP24',
  'mathrubhumi.com': 'Mathrubhumi',
  'washingtoninstitute.org': 'The Washington Institute',
  'opb.org': 'OPB / Associated Press',
  'latimes.com': 'Los Angeles Times',
  'nation.com.pk': 'The Nation',
  'minutemirror.com.pk': 'Minute Mirror',
  'cmta.com.pk': 'Islamabad Metro',
  'newagebd.net': 'New Age',
  'saudigazette.com.sa': 'Saudi Gazette',
  'meduza.io': 'Meduza',
  'newsonair.gov.in': 'NewsOnAIR',
  'hurriyetdailynews.com': 'Hürriyet Daily News',
  'usnews.com': 'U.S. News & World Report',
  'firstpost.com': 'Firstpost',
  'brecorder.com': 'Business Recorder',
  'timesofindia.indiatimes.com': 'The Times of India',
  'investify.pk': 'Investify',
  'fidelity.com': 'Fidelity / Reuters',
  'armyrecognition.com': 'Army Recognition',
  'asiatimes.com': 'Asia Times',
  'troutman.com': 'Troutman Pepper Locke',
  'unn.ua': 'Ukrainian National News (UNN)',
  'clashreport.com': 'Clash Report',
  'ctvnews.ca': 'CTV News',
  'time.com': 'TIME',
  'jpost.com': 'The Jerusalem Post',
  'huffpost.com': 'HuffPost',
  'business-standard.com': 'Business Standard',
  'yenisafak.com': 'Yeni Şafak',
  'africanews.com': 'Africanews',
  'socialnews.xyz': 'Social News XYZ',
  'gcaptain.com': 'gCaptain',
  'rudaw.net': 'Rudaw',
  'thedefensepost.com': 'The Defense Post',
  'trtafrika.com': 'TRT Afrika',
  'thursdaytimes.com': 'The Thursday Times',
  'bignewsnetwork.com': 'Big News Network',
  'kathmandupost.com': 'The Kathmandu Post',
  'taipeitimes.com': 'Taipei Times',
  'dailyindependent.com.pk': 'Daily Independent',
  'idf.il': 'Israel Defense Forces',
  'koreaherald.com': 'The Korea Herald',
  'longbridge.com': 'Longbridge',
  'israelhayom.com': 'Israel Hayom',
  'elevenmyanmar.com': 'Eleven Myanmar',
  'gnlm.com.mm': 'Global New Light of Myanmar',
  'mfa.gov.cn': 'China Foreign Ministry',
  'myanmaritv.com': 'Myanmar International TV',
  'qncnews.com': 'QNC News',
  'antigua.news': 'Antigua News',
  'euronext.com': 'Euronext',
  'globalbankingandfinance.com': 'Global Banking & Finance Review',
  'chinadailyasia.com': 'China Daily Asia',
  'businessday.co.za': 'Business Day',
  'gestionderiesgos.gob.ec': 'Ecuador National Secretariat for Risk Management',
  'theedgemalaysia.com': 'The Edge Malaysia',
  'yicaiglobal.com': 'Yicai Global',
  'china-briefing.com': 'China Briefing',
  'investing.com': 'Investing.com',
  'tomshardware.com': "Tom's Hardware",
  'enghunan.gov.cn': 'Hunan Government Portal / Xinhua',
  'cqrd.gov.cn': 'Chongqing NPC Portal',
  'chaincatcher.com': 'ChainCatcher',
  'thedailystar.net': 'The Daily Star',
  'aninews.in': 'ANI News',
  'ndtv.com': 'NDTV Sports',
  'goal.com': 'Goal.com',
  'internazionale.it': 'Internazionale / Reuters',
  'goachronicle.com': 'Goa Chronicle',
  'trtworld.com': 'TRT World',
  'itv.com': 'ITV News',
  'sabcnews.com': 'SABC News',
  'kremlin.ru': 'The Kremlin',
  'japantimes.co.jp': 'The Japan Times',
  'i24news.tv': 'i24NEWS',
  'israelnationalnews.com': 'Israel National News',
  'energynewsbeat.co': 'Energy News Beat',
  'political.org': 'Political.org',
  'casrai.org': 'CASRAI',
  'engadget.com': 'Engadget',
  'marketscreener.com': 'MarketScreener',
  'news.az': 'News.Az',
  'bnnbloomberg.ca': 'BNN Bloomberg / Reuters',
  'mettisglobal.news': 'Mettis Global',
  'ncronline.org': 'National Catholic Reporter',
  'biz.chosun.com': 'Chosunbiz',
  'aawsat.com': 'Asharq Al-Awsat',
  'nukta.com': 'Nukta',
  'mofa.gov.ae': 'UAE Ministry of Foreign Affairs',
  'tempo.co': 'Tempo',
  'newarab.com': 'The New Arab',
  'wikipedia.org': 'Wikipedia',
  'wikimedia.org': 'Wikimedia Commons',
};

export type Source = { name: string; links: string[] };

function outletName(host: string): string {
  const h = host.replace(/^www\./, '').replace(/^m\./, '').replace(/^en\./, '').replace(/^english\./, '');
  const parts = h.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts.slice(i).join('.');
    if (OUTLETS[key]) return OUTLETS[key];
  }
  return h;
}

export function extractSources(
  html: string,
  ownHost = 'signal24.info',
  primarySources?: string[],
): Source[] {
  const seen = new Set<string>();
  const byName = new Map<string, string[]>();

  const addUrl = (rawUrl: string) => {
    const url = rawUrl.replace(/&amp;/g, '&').trim();
    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return;
    }
    if (host.endsWith(ownHost) || host.endsWith('wikimedia.org') || seen.has(url)) return;
    seen.add(url);
    const name = outletName(host);
    byName.set(name, [...(byName.get(name) ?? []), url]);
  };

  const re = /<a\s[^>]*href="(https?:\/\/[^"]+)"/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    addUrl(m[1]);
  }
  for (const url of primarySources ?? []) {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      addUrl(url);
    }
  }
  return Array.from(byName, ([name, links]) => ({ name, links }));
}
