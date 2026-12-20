// Budget Thunderstorm: deals 9 HP to every living enemy.
local(caster) = stockBattle.resolveFighter(context.source)
local(size) = battle.partySize(0)
local(index) = 0
local(foe)
while (index < size)
{
    foe = battle.fighter(0, index)
    if (foe != null && foe.hp > 0)
    {
        special({ source: caster, target: foe, amount: 9 })
    }
    index = index + 1
}
