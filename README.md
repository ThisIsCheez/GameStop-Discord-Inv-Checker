# GameStop Discord Inventory Checker

A Discord bot to check stock of a specific SKU list or by SKU at GameStop.

This Discord bot uses Puppeteer to send an API query to GameStop, receives a JSON response, then reads the store and inventory information from the response and formats it into a pleasing to read DM. You can get inventory of a specific SKU, or you can create “sets” in a CSV document to search multiple SKUs at once. No API key or 3rd party software/scraper is needed to send queries to GameStop, they just have it open and free for the taking.


# Setup/Requirements 


You will need Node.js installed to use this. Simply launch index.js with Node.js and the Discord bot will start running. You will also need to populate .env with your Discord token, client ID, and guild ID. It is highly suggested to run this behind a VPN, if possible a VPN that swaps servers/IP frequently. It is very easy to send too many queries to GameStop too quickly and you’ll get flagged by their CloudFlare bot detection. 

In the URL for the API query you will see a &radius= argument, this is how many miles from the provided ZIP code the bot will check for inventory. By default it is set to 15 and I HIGHLY suggest not setting it higher if you live in a metro area with a lot of GameStop stores. If you live in a rural area 30 may be safe to use, 100 is the max value.


# Usage


For checking a specific SKU use the following command in Discord:
```/gamestop zipcode: sku:``` Example: ```/gamestop zipcode:60652 sku:22334455```

For checking an entire set use the following command in Discord:
```/gamestop zipcode: setname:``` Example: ```/gamestop zipcode:60652 setname:pfl```

The CSV file provided already has a few sets and SKUs entered as working examples. The first column is the set name, the second column is the name of the product, and the third is the SKU. If multiple products have the same set name in the first column they will be grouped into the same set. 

Example:

| SetName  | ProductName    | SKU      |
|:---------|:---------------|:---------|
| ps5      |     Hitman     |  112233  |
| ps5      | THPS 3+4       | 445566   |
| topps    | 2025 NBA       | 778899   |



# Transparency Disclaimer


There's probably a good chance a handful of the node modules aren't needed. I hit a brick wall at one point during this project and used ChatGPT to help troubleshoot and create portions of this project. 

