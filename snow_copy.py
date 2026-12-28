"""The public Snowball copy. Both pages share the same text and thresholds."""
TEXT = {
    'https://scoopsol.fun/opengraph-image':'https://cianmanrun.github.io/snowball/opengraph-image.png',
    'scoopsol.fun':'cianmanrun.github.io/snowball',
    'buy right after a dump, get extra coins':'One sell, five spots, one snowball',
    'Someone dumps, you get the scoop':'Every dump starts a snowball.',
    'Someone <span class="sc-word"><i>dumps,</i>':'Every <span class="sc-word"><i>dump</i>',
    '</svg></span> you get the scoop':'</svg></span> starts a snowball.',
    'word:"dumps,"':'word:"dump"',
    'Someone sells 0.5 SOL or more and the creator fees buy right behind it. The next 5 buyers split those coins, up to 20% on top of what they bought.':
        'A sell of 0.5 SOL or more gets the ball rolling. Creator fees buy back $SNOWBALL for the next 5 eligible buyers. Each can earn up to 20% extra. Leftovers roll into the next round.',
    'Someone sells 0.5 SOL or more, the creator fees buy behind it, and the next 5 buyers split those coins.':
        'One qualifying sell starts a snowball. The next five eligible buyers split the buyback. Unclaimed coins roll forward.',
    'When someone dumps $SCOOP, the creator fees buy right behind the sell. The next 5 wallets to buy split those coins, up to 20% on top of their own buy.':
        'Explore the Snowball rules. Creator fees fund buybacks after qualifying sells. Five wallets share each round, with a 20% cap and unclaimed coins rolling forward.',
    'Fees waiting for the next dump':'Fees for the next round',
    'Coins scooped':'Coins bought back',
    'Coins given to buyers':'Coins paid to buyers',
    'Five spots, waiting for a dump':'Five spots, waiting for launch',
    'The first sell of 0.5 SOL or more opens these.':'After launch, a sell of at least 0.5 SOL can open a round.',
    'No dump yet':'No snowball yet',
    'When someone sells, the fees buy here and this fills up.':'Each round starts with a buyback funded by creator fees.',
    'Open for ':'Minimum buy of ',
    'Minimum buy of 0.1 SOL or more':'0.1 SOL minimum',
    'Every scoop so far':'Snowball history',
    'No scoops yet. The first one lands here with its sell, the buy behind it and every wallet that got coins.':
        'No rounds yet. Each snowball will show the sell that started it, the buyback and every wallet that received coins.',
    'A dump falls, five buyers eat':'One sell, five spots. Here’s how it rolls.',
    'Seconds later the creator fees buy behind it and catch the coins.':'Available creator fees buy back coins and add them to the snowball.',
    'The next 5 wallets to buy 0.1 SOL or more get a share each.':'The next 5 eligible wallets to buy at least 0.1 SOL each get a spot.',
    'They hold 1 minute and the coins arrive in their wallets.':'Hold for 1 minute to qualify. Any unclaimed coins roll forward.',
    'The worst moment on the chart becomes the best one to buy':'What makes the snowball grow?',
    'Right after a dump nobody wants to go first. On $SCOOP the next 5 buyers get extra coins, so you have a reason to buy the exact second everyone else is scared.':
        'A second sell while spots are open adds to the same snowball. If a buyer leaves early or hits the 20% cap, the leftover coins roll into the next round.',
    'Someone sells 2 SOL. The fees have 1 SOL waiting, so they scoop 1 SOL of coins. You buy 1 SOL and take a spot.':
        'Someone sells 2 SOL. The round uses 1 SOL in fees to buy back coins. You take a spot with a 1 SOL buy. Your share depends on the other buyers.',
    'Same dump, two coins':'Same sell, two outcomes',
    'The red candle prints and everyone waits for someone else to buy it.':'A sell prints a red candle. What happens next depends on who buys and sells.',
    'The fees buy behind the sell, and the next 5 buyers get extra coins for going first.':'The buyback adds coins to the snowball for up to 5 eligible wallets.',
    'Both charts are drawn as an example.':'Both charts are examples. A buyback does not guarantee a price recovery.',
    'How big is your scoop?':'How big is your share?',
    'The fees scoop up':'Buyback size',
    'Not enough fees waiting, so this dump passes without a scoop.':'Below 0.03 SOL in fees, this sell can pass without a buyback.',
    'Worth at the price you bought. Hold 1 minute to get them.':'Estimated at your entry price. The 1-minute hold and 20% cap apply.',
    'On the menu':'Snowball rules',
    'Your part joins the next scoop':'Your share rolls into the next round',
    'No spot in that scoop':'No spot in that round',
    'The same scoop gets bigger':'The same snowball grows',
    'They go into the next scoop':'They roll into the next snowball',
    'The dump can pass, no scoop':'The buyback may be skipped',
    'Did you get a scoop?':'Did you catch a snowball?',
    'No scoops for this wallet yet.':'No rewards yet. Snowball has not launched.',
    'Every wallet that got coins':'Snowball payouts',
    'Buyers who took a spot after a dump and held for 1 minute, with the transaction that sent their coins.':
        'After each round, check who held for 1 minute, how many coins they received and the transaction for each payout.',
    'Nobody has been sent coins yet. The first delivery shows up here.':'No payouts yet. The first confirmed transfer will appear here after launch.',
    'Disclaimers to protect myself':'Before you buy',
    'We can pause or end the scoops and sends on any day, and the fees and coins left at that point go to the dev.':
        'The developer can pause or stop buybacks and payouts at any time and retain any remaining fees and coins.',
    'The team keeps some of the supply across several wallets and is free to buy or sell it at any moment.':
        'The team may hold tokens across multiple wallets and may buy or sell at any time.',
    ' is a memecoin made for fun that can go to zero, so buying it is at your own risk and the dev is not liable for losses, bugs or failed transactions.':
        ' is a memecoin and may lose all its value. You bear the risk of losses, bugs and failed transactions. Rewards are not guaranteed.',
    ' coins in the scoop':' coins in the snowball',
    '"Scoop "':'"Round "',
    'Scooped':'Payouts',
    '$SCOOP':'$SNOWBALL',
    'Scoop':'Snowball',
}

def copy(s):
    for old,new in TEXT.items():
        s=s.replace(old,new)
    return s

