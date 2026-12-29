// Word lists for the tidy step (SPEC §4.5). They decide only one thing: whether a capital right after a cut may be
// taken away. A word that is also a common first name or a month (will, may, mark, rose, hope, jan…) is left out on
// purpose: a wrong capital is a smaller fault than a name without one.
const set = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/));

/** Words that are almost never a name, English and Dutch. */
export const COMMON_WORDS = set(`
a able about above accept across act action active actual actually add adult advice after again against age ago agree
ahead all allow almost alone along already also although always am among amount an and anger another answer any anybody
anyone anything anyway apart apartment app appear apply are area around arrive as ask asleep at attempt attention
automated available average avoid away back bad balance barrage base basic be beautiful became because become becoming
been before began begin behind being believe below best better between beyond big bigger bit black blue body book both
bottom box break breakfast bring brother brought budget build building built business busy but button buy by calendar
call came can cannot car card care career carry case catch cause certain chair chance change cheap check child children
choice choose circumstances city class clean clear clearly close clothes code coffee cold colour come comes coming
common company compare complete completely concerned condition consider consistency consistent content continue
control conversation cook cool copy correct cost could country couple course cover create created creating creation
creative curious current currently customer cut daily dark data date day days deal decide decided decision deep describe
design desk detail develop did diet difference different difficult dinner direct direction directly do document does
doing done door doubt down draw dream drink drive drop dry during each earlier early easier easily easy eat edge effort
either else email emotion empty end energy engage enjoy enough enter entire equally especially essentially even evening
event eventually ever every everybody everyone everything exactly example excited exciting exercise expect expensive
experience explain extra eye face fact fail fair fairly fall family far fast feel feeling feels fell felt few field
figure file fill final finally find fine finish finished first fit five fix fixed flat floor focus follow food for force
forget form forward found four free freedom frequently fresh friend friends from front full fully fun further future
gave general generalized generally genuine genuinely get gets getting give given gives giving glad go goal goals goes
going gone good got great green grey ground group grow growth guess habit had half hand happen happened happens happy
hard hardly has have having he head health healthy hear heard heart heavy held help helpful helping hence her here
herself hey high higher him himself his hit hold home honest honestly hour hours house how however huge hundred hurt
idea ideas if image imagine immediately important impossible improve in include including indeed information inside
instance instead intelligent interest interested interesting intermediate interview into investing is issue it item its
itself job join just keep keeps kept key kind kitchen knew know knowing knowledge known knows large last late later
launch lay layout lead learn learning learns least leave left less let letter level life light like likely line list
listen little live living long longer look looked looking looks lose lost lot loud love low lower lunch machine made
main mainly make makes making man manage many market matter maybe me mean means meant measure meet meeting member mental
mentally mention message met middle might mile mind mine minute minutes miss missing mistake moment money month months
more morning most mostly mother move moved moving much music must my myself narrow near nearly necessary need needed
needs neither nest never new news next nice night no nobody noise none normal normally not note nothing notice now number
obviously of off offer office often okay old on once one ones only onto open operate operating option or orange order
ordinary other others our out outside over own page paid pain pair paper parent part particular particularly party pass
past patient pattern pay people per perfect perhaps person personal phone photo pick picture piece place plan planned
planning plans play please point poor popular position possible possibly post potential potentially power practice prefer
preferably prepare present press pretty prevent previous previously price print private probably problem problems process
product productive products professional progress project proof proper properly protect proud prove public pull purely
purpose push put puts putting quality quarter question questions quick quickly quiet quietly quite raise ran rather reach
read reading ready real realistic really reason receive recent recently red reduce regret regular relationship release
remain remember remove repeat replace reply report research respond rest result results return review right road role room
round routine run running safe said same save saw say saying says schedule school screen search second section see seem
seems seen self sell send sense sent separate serious service set setting several shape share she shift ship shop short
shorter should show showing shown shut sick side sign similar similarly simple simply since single sister sit situation
six size skill skills skin sleep slightly slow slowly small smaller smart smile so social software solid solution solve
some somebody somehow someone something sometimes somewhat somewhere soon sorry sort sound space speak special specific
specifically spend spent spoke spread stand standard start started starting starts state stay step steps still stood stop
stopped store story straight strange street strict strong structure structured struggle study stuff style subject such
suddenly suggest suit summer sun super support supposed sure surprise surrounding system table take taken takes taking
talk talked talking task taste teach team tell ten tend tension terms test text than thank thanks that the their them
themselves then there therefore these they thing things think thinking third this those though thought thoughts thousand
three through throughout throw thus ticket time times tired title to today together told tomorrow tonight too took tool
top total totally touch towards track train travel tried trip trouble true truly trust truth try trying turn turned
twelve twenty twice two type under understand understanding unfortunately unless until up upon us use used useful user
using usual usually value various vary very view visit voice wait waiting wake walk walked walking wall want wanted
wanting wants warm was wash waste watch watching water way ways we wear weather week weekend weekly weeks weight welcome
well went were what whatever when whenever where whereas wherever whether which while white who whole whom whose why wide
willing win wind window winter wish with within without woman wonder wood word words work worked working works world worry
worse worst worth would write writing written wrong wrote yes yesterday yet you young your yours yourself
aan aandacht aankomen aantal achter af al alle alleen allemaal alles als altijd ander andere anders anderhalf avond baan
bedoel bedrijf beetje begin begint begonnen bekend belangrijk ben beneden bent bepaald bereiken best beste beter bezig
bij bijna bijvoorbeeld binnen blij blijft blijven boek boven brengen buiten buurt daar daarbij daardoor daarna daarom
dacht dag dagen dan dat de deel deur deze dezelfde dicht die ding dingen dit doe doen doet door doordat dragen drie
drinken druk dus duidelijk duur echt echter een eens eerste eigen eigenlijk eind einde elk elkaar elke en enige enkel
enkele enorm er eraan ergens erg erin even eten extra feit gaan gaat gang gauw gebeurt gebruik gebruiken gedaan geeft
geen gegaan gegeven geheel gehad geld geleden gelijk geloof geluk gemaakt genoeg gesprek geven geweest gewoon ging goed
goede graag groot grote haar had hadden half halen hand hard hebben hebt heeft heel heen helemaal helpen hem hen het hier
hierbij hij hoe hoeveel hoewel hoofdstuk hoog hoop huis hun idee ieder iedere iedereen iemand iets ik in inclusief is
jaar jaren jij jou jouw jullie kamer kan kans kant keer kijk kijken klaar klein kleine klopt koffie komen komt kon konden
kort krijgen kun kunnen laat laatste land lang langer langs laten leggen lekker leren leuk leven lezen liefde liep
liever liggen links lopen maak maakt maar maken man manier me mee meer meest meestal mensen met middag mij mijn minder
misschien moest moet moeten mogelijk mogen moment momenteel mooi mooie morgen na naar naarmate naast nacht namelijk
natuurlijk nee nemen net niemand niet niets nieuw nieuwe nog nooit nu of om omdat omgeving onder ondertussen ongeveer ons
onszelf onze ook oom op open opeens opnieuw oud oude over overal overleg paar pas plaats plan plek plezier praten
precies probeer probleem proberen rechts reden rond ruim rustig samen schrijven sinds slaan slapen slecht slechts snel
soms soort staan staat stad steeds straat straks straten stuk te tegen tegenover ten ter terug terwijl tijd tijdens
toch toe toen tot totdat trots tussen twee tweede uit uiteindelijk uitdaging uur vaak vaker van vanaf vandaag vanuit
vanwege veel ver verder verschil verschillende vertellen vervolgens vier vijf vinden vindt vol volgende volgens voor
vooral voorbeeld voordat voorheen vorige vraag vragen vriend vrienden vroeg vroeger waar waarin waarom waarop waarschijnlijk
want waren was wat we week weer weet weg wel welk welke werd werden werk werken werkt weten wie wij wijk wil wilde willen
willing wilt woonkamer woord worden wordt zal zeer zeg zeggen zegt zei zelf zelfs zes zetten zich zie zien ziet zij zijn
zit zitten zo zoals zodat zoeken zonder zou zouden zoveel zullen
`);

/** Endings that names rarely have (used only for words of at least 7 letters). */
export const COMMON_ENDING =
  /(?:[^aeiou]ing|ying|ations?|itions?|ctions?|iveness|fulness|ility|ements|ingly|ically|ously|ively|atively|ated|ized|ised|ening|elijke?|heden|heid|ingen|eerde?|ische?)$/u;

/** A sentence does not end on one of these, so a full stop after it is wrong. Lower case only ("vitamin A."). */
export const NEVER_LAST = set(`
a an the my your our their and or but because although whereas than every
de een mijn jouw onze en maar omdat hoewel terwijl zodat
`);

/** A question word before it lets a sentence end on "is" ("that is what it is"). */
export const QUESTION_WORDS = set(
  'what which who whom where how whatever whoever wherever why than as wat waar wie hoe welke waarom dan',
);
export const PRONOUNS = set(
  'i you he she it we they there here this that these those who ik jij hij zij het we dit dat er',
);
export const BE = set('is are was were');
/** "because I." and "dus ik." are only the start of a clause. */
export const CLAUSE_STARTS = set('because so but although omdat dus want maar hoewel terwijl');
export const SUBJECTS = set('i he she we they ik hij we');
export const MODALS = set('can could would should must cannot');
export const BASE_VERBS = set(`
accept act add ask avoid be become begin believe bring build buy call change check choose clean come consider continue
create cut decide do draw drink drive eat end enjoy expect explain feel figure fill find finish fix focus follow forget
get give go grow have hear help hold imagine improve keep know learn leave let live look lose make manage mean meet move
need offer open pay pick plan play prepare prevent put reach read reduce remember remove replace run save say see sell
send set share show sleep solve speak spend stand start stay stop study suggest support take talk tell test think travel
try turn understand use wait wake walk want watch wear work write
`);

/** Words people say twice while they look for the next one. "that that", "had had" and "very very" can be meant. */
export const REPEATABLE = set(`
i a an the to and of in it we you he she they my your our their his her but or if for at on with as this was are have be
would could can when where which who what because from by i've i'm i'd i'll it's we're they're
de het een en ik we wij van te die in op met maar als of om voor bij naar dan mijn zijn er
`);
