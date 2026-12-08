/**
 * Flavors the owner asked to add (2026-12-08): "all the flavors are available, but the catalog lists only a few".
 * Each flavor below is sold in the U.S. in this size per the brand's own information (checked 2026-12-08), and is
 * priced exactly like the owner's corrected catalog prices that brand at the same size / case count:
 *   Monster 16 OZ 24CT $38.50 · Monster 24 OZ 12CT $42.49 · Celsius 12 OZ 12CT $20.49 · C4 16 OZ 12CT $25.99
 *   Ghost 16 OZ 12CT $26.99 · Red Bull 8.4 OZ 24CT $40.99 · Red Bull 12 OZ 24CT $54.99 · Bang 16 OZ 12PK $24.99
 *   Alani 12 OZ 12PK $23.99 · Bloom 12 OZ 12PK $24.99
 * Sources (official):
 *   Red Bull  — redbull.com/us-en/energydrink product pages ("Available sizes: 8.4 fl oz, 12 fl oz").
 *   Celsius   — celsius.com/products/celsius (31-flavor Celsius line, the 12 fl oz can; Essentials 16 oz not added).
 *   C4        — cellucor.com store feed: "12 Pack / 16oz" C4 Performance Energy and C4 Ultimate (Smart Energy is 12 oz: not added).
 *   Ghost     — drinkghost.com store feed (full cans; half cans are 8.4 oz: not added).
 *   Alani Nu  — alaninu.com store feed (tag "12oz", single flavors; minis 8.4 oz and sold-out seasonal not added).
 *   Bloom     — bloomnu.com store feed, "Sparkling Energy" flavors.
 *   Bang      — Bang Energy press release, May 18 2026 (bevnet.com), current 16 oz lineup.
 *   Monster   — monsterenergy.com/en-us energy-drinks pages as indexed by web search (the site refuses automated reading);
 *               16 oz lines Monster Energy, Reserve, Ultra (Zero Sugar), Juice; 24 oz Zero Sugar. Java (15 oz) and
 *               Rehab (15.5 oz) not added.
 * Flavors that the catalog already has under another spelling are not added again (e.g. Ghost "Strawbango" =
 * catalog "STRAWBERRY MANGO", Alani "Watermelon Wave" = "ALANI WATERMELON", C4 "Strawberry Watermelon Ice").
 * Rows: [name shown in the app, case price in cents, catalog group, department, source].
 */
export const ADDED_FLAVORS_FILE = 'Missing flavors added (brand websites, 2026-12-08)';

export type AddedFlavorRow = [name: string, cents: number, group: string, department: string, source: string];

const E = 'ENERGY ENHANCER / DRINKS';
const rows = (group: string, size: string, cents: number, source: string, names: string[]): AddedFlavorRow[] =>
  names.map((n) => [`${n} ${size}`, cents, group, E, source]);

export const ADDED_FLAVORS: AddedFlavorRow[] = [
  ...rows('Monster', '16OZ 24CT', 3850, 'monsterenergy.com (US)', [
    'MONSTER ZERO SUGAR',
    'MONSTER ZERO SUGAR STRAWBERRY SHOT',
    'MONSTER VANILLA SHOT',
    'MONSTER ZERO SUGAR VANILLA SHOT',
    'MONSTER NITRO SUPER DRY',
    'MONSTER ASSAULT',
    'MONSTER LANDO NORRIS',
    'MONSTER RESERVE WATERMELON',
    'MONSTER RESERVE ORANGE DREAMSICLE',
    'MONSTER RESERVE KIWI STRAWBERRY',
    'MONSTER RESERVE WHITE PINEAPPLE',
    'MONSTER RESERVE PEACHES N CREAM',
    'MONSTER ULTRA RED WHITE & BLUE RAZZ',
    'MONSTER ULTRA PUNK PUNCH',
    'MONSTER ULTRA BLUE HAWAIIAN',
    'MONSTER ULTRA VICE GUAVA',
    'MONSTER ULTRA STRAWBERRY DREAMS',
    'MONSTER ULTRA SUNRISE',
    'MONSTER ULTRA PEACHY KEEN',
    'MONSTER ULTRA FANTASY RUBY RED',
    'MONSTER ULTRA PARADISE',
    'MONSTER ULTRA FIESTA MANGO',
    'MONSTER ULTRA WATERMELON',
    'MONSTER ULTRA ROSA',
    'MONSTER ULTRA RED',
    'MONSTER ULTRA BLUE',
    'MONSTER ULTRA BLACK',
    'MONSTER JUICE PIPELINE PUNCH',
    'MONSTER JUICE PACIFIC PUNCH',
    'MONSTER JUICE RIO PUNCH',
    'MONSTER JUICE VIKING BERRY',
    'MONSTER JUICE KHAOTIC',
    'MONSTER JUICE AUSSIE STYLE LEMONADE',
    'MONSTER JUICE BAD APPLE',
  ]),
  ...rows('Monster', '24OZ 12CT', 4249, 'monsterenergy.com (US)', ['MONSTER ZERO SUGAR']),
  ...rows('Celsius', '12OZ 12CT', 2049, 'celsius.com', [
    'CELSIUS SPARKLING GALAXY VIBE',
    'CELSIUS SPARKLING ASTRO VIBE',
    'CELSIUS SPARKLING OASIS VIBE',
    'CELSIUS SPRITZ VIBE WINTER EDITION',
    'CELSIUS SPRITZ VIBE SUMMER EDITION',
  ]),
  ...rows('C4', '16OZ 12CT', 2599, 'cellucor.com', [
    'C4 FROZEN BOMBSICLE',
    'C4 SOUR GUMMY SPLASH',
    'C4 MIDNIGHT CHERRY',
    'C4 CHERRY LIMEADE',
    'C4 ARCTIC SNOW CONE',
    'C4 GRAPE FROST',
    'C4 CEREAL KILLER',
    'C4 JOLLY RANCHER GREEN APPLE',
    'C4 JOLLY RANCHER WATERMELON',
    'C4 JOLLY RANCHER PEACH',
    'C4 POPSICLE GRAPE',
    'C4 POPSICLE HAWAIIAN PINEAPPLE',
    'C4 POPSICLE ORANGE CREAMSICLE',
    'C4 ULTIMATE FROZEN BOMBSICLE',
    'C4 ULTIMATE ARCTIC SNOW CONE',
    'C4 ULTIMATE SOUR BLUE RAZZILLA',
    'C4 ULTIMATE TROPICAL TUNDRA FROST',
    'C4 ULTIMATE CHERRY BOMB FROST',
    'C4 ULTIMATE FROST BITTEN CITRUS',
    'C4 ULTIMATE ELECTRIC SOUR APPLE',
    'C4 ULTIMATE ORANGE CREAM',
  ]),
  ...rows('Ghost', '16OZ 12CT', 2699, 'drinkghost.com', [
    'GHOST OG',
    'GHOST BLUE RASPBERRY',
    'GHOST CITRUS',
    'GHOST ELECTRIC LIMEADE',
    'GHOST TROPICAL MANGO',
    'GHOST RASPBERRY CREAM',
    'GHOST PEACHES',
    'GHOST ICED TEA LEMONADE',
    "GHOST 'MERICA POP",
    'GHOST SOUR PINK LEMONADE',
    'GHOST WARHEADS SOUR WATERMELON',
    'GHOST WARHEADS SOUR GREEN APPLE',
    'GHOST SOUR STRIPS RAINBOW',
    'GHOST SOUR STRIPS APPLEBERRY',
    'GHOST BUBBLICIOUS ORIGINAL',
    'GHOST BUBBLICIOUS STRAWBERRY SPLASH',
    'GHOST A&W ROOT BEER',
    'GHOST 7UP LEMON LIME SODA',
  ]),
  ...rows('Red Bull', '8.4OZ 24CT', 4099, 'redbull.com/us-en', [
    'RED BULL ZERO',
    'RED BULL WINTER EDITION PISTACHIO & BERRIES',
    'RED BULL APPLE EDITION FUJI APPLE & GINGER',
    'RED BULL AMBER EDITION STRAWBERRY APRICOT',
    'RED BULL WINTER EDITION SUGARFREE PISTACHIO & BERRIES',
    'RED BULL SUMMER EDITION SUGARFREE SUDACHI LIME',
    'RED BULL ICED EDITION SUGARFREE ICED VANILLA BERRY',
    'RED BULL PEACH EDITION SUGARFREE WHITE PEACH',
    'RED BULL PINK EDITION SUGARFREE WILD BERRIES',
    'RED BULL SEA BLUE EDITION SUGARFREE JUNEBERRY',
  ]),
  ...rows('Red Bull', '12OZ 24CT', 5499, 'redbull.com/us-en', [
    'RED BULL ZERO',
    'RED BULL SEA BLUE EDITION JUNEBERRY',
    'RED BULL WINTER EDITION SUGARFREE PISTACHIO & BERRIES',
    'RED BULL ICED EDITION SUGARFREE ICED VANILLA BERRY',
    'RED BULL PEACH EDITION SUGARFREE WHITE PEACH',
    'RED BULL PINK EDITION SUGARFREE WILD BERRIES',
    'RED BULL SEA BLUE EDITION SUGARFREE JUNEBERRY',
  ]),
  ...rows('Bang', '16OZ 12PK', 2499, 'Bang Energy press release (May 2026)', ['BANG LIME POP DROP', 'BANG BLACK CHERRY VANILLA', 'BANG STAR BLAST', 'BANG AMERICAN BERRY']),
  ...rows('Alani', '12OZ 12PK', 2399, 'alaninu.com', [
    'ALANI LIME SLUSH',
    'ALANI PURPLE COTTON CANDY',
    'ALANI STRAWBERRY SUNRISE',
    'ALANI SHERBET SWIRL',
    'ALANI CHERRY TWIST',
    'ALANI JUICY PEACH',
    'ALANI DREAM FLOAT',
    'ALANI COSMIC STARDUST',
  ]),
  ...rows('Bloom', '12OZ 12PK', 2499, 'bloomnu.com', ['BLOOM ENERGY PEAR SCARE', 'BLOOM ENERGY STRAWBERRY ROSE']),
];
