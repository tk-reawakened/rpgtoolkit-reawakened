// Mascot display case inside the High School display room.
if (demo_ending_done == 1)
{
    mwin("The Main MacGuffin sits proudly in its display case. Open this project in the TK Reawakened editor to change the world, dialogue, items, or battles!")
    wait()
    mwincls()
    end()
}
if (demo_mascot_recovered == 1)
{
    takeitem("mascot-trophy.itm")
    demo_mascot_recovered = 0
    demo_ending_done = 1
    quest_main_stage = 4
    quest_main_objective$ = "Quest complete! Open this project in the TK Reawakened editor to make it yours."
    mediaplay("music/demo-victory.mid", { track: "music", loop: 1 })
    mediaplay("sfx/demo-quest.wav", { track: "sfx", loop: 0 })
    mwin("You return the Main MacGuffin to the display case. Nothing happens.")
    mwin("Destiny: Magnificent. Working perfectly.")
    wait()
    mwincls()
    mwin("The phone buzzes -- Destiny: Great job! The council also approved 47 side quests and a fishing minigame.")
    mwin("Rowan: Declined. Scope creep rejected. Returning to annual leave.")
    wait()
    mwincls()
    mwin("THE END -- Thanks for playing BASIC DEMO! Open this project in the editor to make it your own game.")
    wait()
    mwincls()
    end()
}
mwin("An empty glass display case. Plaque: THE MAIN MACGUFFIN (Missing).")
wait()
mwincls()
