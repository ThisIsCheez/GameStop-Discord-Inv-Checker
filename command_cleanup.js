require('dotenv').config();
const { REST, Routes } = require('discord.js');

const clientId = process.env.DISCORD_CLIENT_ID; // your bot's app ID
const guildId = process.env.DISCORD_GUILD_ID;   // your test server ID (if needed)
const token = process.env.DISCORD_TOKEN;

const rest = new REST({ version: '10' }).setToken(token);

(async () => {
  try {
    console.log('🔍 Fetching commands...');
    const commands = await rest.get(
      Routes.applicationGuildCommands(clientId, guildId) // use for guild
      // Routes.applicationCommands(clientId) 👈 use for global instead
    );
    console.log('Current commands:', commands);

    // Delete ALL guild commands
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: [] });

    // If you also want to wipe global, uncomment:
    // await rest.put(Routes.applicationCommands(clientId), { body: [] });

    console.log('✅ Commands cleared!');
  } catch (error) {
    console.error(error);
  }
})();
