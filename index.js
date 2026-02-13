require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { Client, GatewayIntentBits, Partials, REST, Routes, SlashCommandBuilder } = require('discord.js');
const puppeteer = require('puppeteer');

if (!process.env.DISCORD_TOKEN) {
  console.error('Missing DISCORD_TOKEN in .env');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages
  ],
  partials: [Partials.Channel]
});

// ----------------- CSV LOADING -----------------
// Reads pokemon_sets.csv and builds maps for lookup.
// Accepts headers like "Set Name" or "SetName" (flexible).
const csvPath = path.resolve(__dirname, 'skulist.csv');
const setDataExact = new Map(); // exact lowercase key -> [{ productName, sku }, ...]
const setDataAlpha = new Map(); // alpha (alnum-only) -> exactKey (first seen)

function normalizeExact(name) {
  return String(name || '').toLowerCase().trim();
}
function normalizeAlpha(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

try {
  const csvContent = fs.readFileSync(csvPath, 'utf-8');
  const records = parse(csvContent, {
    columns: header => header.map(h => h.trim()), // trim header names
    skip_empty_lines: true,
  });

  if (!Array.isArray(records) || records.length === 0) {
    console.warn('CSV loaded but contains no rows.');
  } else {
    // detect which column names are present
    const sampleKeys = Object.keys(records[0]);
    let setKey, productKey, skuKey;

    for (const k of sampleKeys) {
      const nk = k.toLowerCase().replace(/\s+/g, '');
      if (!setKey && (nk === 'setname' || (nk.includes('set') && nk.includes('name')))) setKey = k;
      if (!productKey && (nk === 'productname' || nk.includes('product'))) productKey = k;
      if (!skuKey && (nk === 'sku')) skuKey = k;
    }

    // fallback to first three columns if detection failed
    if (!setKey) setKey = sampleKeys[0];
    if (!productKey) productKey = sampleKeys[1] ?? sampleKeys[0];
    if (!skuKey) skuKey = sampleKeys[2] ?? sampleKeys[1] ?? sampleKeys[0];

    for (const row of records) {
      const rawSet = (row[setKey] ?? '').toString();
      const productName = (row[productKey] ?? '').toString().trim();
      const sku = (row[skuKey] ?? '').toString().trim();

      if (!rawSet || !sku) continue;

      const exact = normalizeExact(rawSet);
      const alpha = normalizeAlpha(rawSet);

      if (!setDataExact.has(exact)) setDataExact.set(exact, []);
      setDataExact.get(exact).push({ productName, sku });

      // only set alpha->exact for the first occurrence to prefer that set label
      if (alpha && !setDataAlpha.has(alpha)) setDataAlpha.set(alpha, exact);
    }

    console.log(`✅ Loaded ${records.length} CSV entries for sets`);
    console.log('Loaded set keys (exact):', [...setDataExact.keys()].slice(0, 50));
  }
} catch (err) {
  console.error('Failed to load CSV:', err);
  // don't exit here — if CSV missing we still allow SKU lookup; but warn user
  // If you prefer to force CSV existence, uncomment the next line:
  // process.exit(1);
}

// ----------------- Slash Command Registration -----------------
async function registerSlashCommand() {
  const setsForChoices = [...setDataExact.keys()]
    .slice(0, 25) // Discord max choices per option is 25
    .map(key => ({
      name: key,
      value: key,
    }));

  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

const commandData = new SlashCommandBuilder()
  .setName('gamestop')
  .setDescription('Check GameStop inventory by set name or SKU')
  .addStringOption(option =>
    option
      .setName('zipcode')
      .setDescription('Zip code to search near')
      .setRequired(true)
  )
  .addStringOption(option =>
    option
      .setName('setname')
      .setDescription('Choose a set name')
      .addChoices(...setsForChoices)
      .setRequired(false)
  )
  .addStringOption(option =>
    option
      .setName('sku')
      .setDescription('Or enter a specific SKU number')
      .setRequired(false)
  );


  try {
    await rest.put(
      Routes.applicationCommands(process.env.DISCORD_CLIENT_ID),
      { body: [commandData.toJSON()] }
    );
    console.log('✅ Slash command registered');
  } catch (error) {
    console.error('Error registering slash command:', error);
  }
}

registerSlashCommand();

// ----------------- Discord bot -----------------
client.once('ready', () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName !== 'gamestop') return;

  // Get options
  const setName = interaction.options.getString('setname');
  const skuInput = interaction.options.getString('sku');
  const zip = interaction.options.getString('zipcode');

  // Validation: require either setName or skuInput, but not both empty
  if (!setName && !skuInput) {
    return interaction.reply({
      content: 'Please provide either a set name or a SKU.',
      flags: 64, // ephemeral
    });
  }

  // Prepare lookup
  let skusToCheck = [];
  let skuToProductName = new Map();
  let isSetSearch = false;

  if (setName) {
    // Lookup by set name (CSV)
    const exactKey = normalizeExact(setName);
    const setEntries = setDataExact.get(exactKey);
    if (!setEntries) {
      return interaction.reply({
        content: `No SKUs found for set "${setName}".`,
        flags: 64,
      });
    }
    isSetSearch = true;
    skusToCheck = setEntries.map(e => String(e.sku));
    for (const e of setEntries) {
      skuToProductName.set(String(e.sku), e.productName || String(e.sku));
    }
  } else {
    // Lookup single SKU
    if (!/^\d+$/.test(skuInput)) {
      return interaction.reply({
        content: 'SKU must be a numeric value.',
        flags: 64,
      });
    }
    skusToCheck = [skuInput];
  }

  await interaction.reply({
    content: `Checking GameStop inventory for ${isSetSearch ? `set "${setName}"` : `SKU ${skuInput}`} near ${zip}... (this may take a few seconds)`,
    flags: 64,
  });

  try {
    const skuParam = skusToCheck.join(',');
    const data = await fetchGameStopInventory(skuParam, zip);
    const stores = data?.stores || [];

    if (!stores.length) {
      return interaction.followUp({
        content: isSetSearch
          ? `No stores found for set "${setName}" near ${zip}.`
          : `No stores found for SKU ${skuInput} near ${zip}.`,
        flags: 64,
      });
    }

    // Build a DM-friendly reply
    let dm = isSetSearch
      ? `Inventory for set "${setName}" near ${zip}:\n\n`
      : `Inventory for SKU ${skuInput} near ${zip}:\n\n`;

    for (const store of stores) {
      const name = (store.name || 'Unnamed Store').trim();
      const id = store.ID || store.id || 'N/A';
      const addrParts = [
        store.address1 ? store.address1.trim() : null,
        store.city ? store.city.trim() : null,
        store.stateCode || store.state || null,
        store.postalCode ? store.postalCode.trim() : null
      ].filter(Boolean);
      const addr = addrParts.join(', ');

      dm += `🏬 ${name} (ID: ${id})\n`;

      // For each SKU in the request (single or multiple)
      for (const sku of skusToCheck) {
        // Find inventory entry matching the SKU
        let invEntry = null;
        if (Array.isArray(store.inventory)) {
          invEntry = store.inventory.find(it =>
            String(it.sku) === String(sku) ||
            String(it.SKU) === String(sku) ||
            String(it.productId) === String(sku) ||
            String(it.id) === String(sku)
          ) || null;
        }

        // Fallback: some responses embed product info differently
        if (!invEntry && Array.isArray(store.products)) {
          const prod = store.products.find(p =>
            String(p.sku || p.id || p.productId) === String(sku)
          );
          if (prod) invEntry = prod.availability ? prod.availability[0] : prod;
        }

// Determine count / availability
let availabilityText = 'Out of stock';
if (invEntry) {
  const rawCount = (typeof invEntry.count !== 'undefined') ? invEntry.count
                    : (typeof invEntry.storeQty !== 'undefined') ? invEntry.storeQty
                    : (typeof invEntry.available !== 'undefined') ? invEntry.available
                    : null;

  // ---------------------------
  // ✔ FIXED COUNT LOGIC HERE ✔
  // ---------------------------
  if (typeof rawCount === 'number') {
    if (rawCount === -1) {
      availabilityText = 'Out of stock';
    } else {
      const fixedCount = rawCount + 1; // GameStop: 0 means 1, 1 means 2…
      availabilityText = `**\`${fixedCount} in stock\`**`;
    }
  } else if (invEntry.isInStock === true || invEntry.inStock === true) {
    availabilityText = 'In stock (count unknown)';
  } else {
    availabilityText = 'Out of stock';
  }

} else {
  availabilityText = 'No inventory info';
}

        // Replace SKU with ProductName when we have it (set search)
        const displayName = skuToProductName.get(String(sku)) || sku;
        dm += `    ${displayName}: ${availabilityText}\n`;
      }

      dm += '\n';
    }

    // Try DM first, fallback to channel (truncate if needed)
    try {
      await interaction.user.send(dm);
      await interaction.followUp({ content: '📬 Results sent to your DMs.', flags: 64 });
    } catch (e) {
      const short = dm.length > 1900 ? dm.slice(0, 1900) + '\n\n... (truncated)' : dm;
      await interaction.followUp({ content: `I couldn't DM you. Here are the results:\n\n${short}`, flags: 64 });
    }

  } catch (err) {
    console.error('checkstock error:', err);
    await interaction.followUp({ content: `❌ Failed to fetch inventory: ${err.message}`, flags: 64 });
  }
});

/**
 * Uses Puppeteer to fetch the Stores-FindStores JSON.
 * Returns parsed JSON or throws on block/no-JSON.
 *
 * THIS FUNCTION MATCHES YOUR ORIGINAL APPROACH (Puppeteer + page.evaluate).
 * I did not change how this fetches or parses the response.
 */
async function fetchGameStopInventory(sku, zip) {
  const url = `https://www.gamestop.com/on/demandware.store/Sites-gamestop-us-Site/default/Stores-FindStores?hasCondition=true&products=${sku}&radius=15&postalCode=${zip}`;
  console.log('Fetching URL:', url);

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled']
  });

  try {
    const page = await browser.newPage();
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36'
    );
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9', 'Accept': 'application/json' });

    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });

    // human-like small delay
    await new Promise(r => setTimeout(r, 1000 + Math.floor(Math.random() * 1500)));

    // attempt to pull raw body text
    const bodyText = await page.evaluate(() => document.querySelector('body')?.innerText || '');

    // quick block detection
    if (!bodyText || bodyText.trim().startsWith('<') || /sorry|access denied|blocked/i.test(bodyText)) {
      throw new Error('Blocked_by_GameStop_or_nonJSON_response');
    }

    // try parse directly
    try {
      return JSON.parse(bodyText);
    } catch (e) {
      // try to extract JSON blob that contains "stores"
      const match = bodyText.match(/\{[\s\S]*"stores"[\s\S]*\}/);
      if (match) return JSON.parse(match[0]);
      throw new Error('JSON parse error: No JSON data found');
    }
  } finally {
    await browser.close();
  }
}

client.login(process.env.DISCORD_TOKEN);
