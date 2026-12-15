// Darren boss custom AI: telegraphs Executive Cape Slam one turn before delivering it.
local(caster) = stockBattle.resolveFighter(context.source)
local(victim) = stockBattle.resolveFighter(context.target)
demo_darren_turn = demo_darren_turn + 1
if (demo_darren_charged == 1)
{
    demo_darren_charged = 0
    mwin("Lord Slightly Inconvenient unleashes Executive Cape Slam!")
    wait()
    mwincls()
    special({ source: caster, target: victim, amount: 14 })
    end()
}
if (demo_darren_turn == 2 || demo_darren_turn == 4 || demo_darren_turn == 6)
{
    demo_darren_charged = 1
    mwin("Lord Slightly Inconvenient whips his cape high! A heavy Cape Slam is coming next turn!")
    wait()
    mwincls()
    end()
}
stockBattle.attack(caster, victim)
