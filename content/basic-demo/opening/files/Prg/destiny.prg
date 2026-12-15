// Destiny, outside the high school.
if (demo_ending_done == 1)
{
    mwin("Destiny: Magnificent. Ticket closed before five. Go edit the project whenever you want.")
    wait()
    mwincls()
    end()
}
if (demo_mascot_recovered == 1)
{
    mwin("Destiny: You actually got it back! Take it inside the display room right behind me.")
    wait()
    mwincls()
    end()
}
if (demo_destiny_briefed == 0)
{
    demo_destiny_briefed = 1
    quest_main_stage = 2
    quest_main_objective$ = "Head east into the Woodland to reach the rival clubhouse and recover the mascot."
    phone_msg_count = 4
    phone_msg_4_from$ = "Destiny"
    phone_msg_4_text$ = "rival school took the mascot east into the woods. branch out."
    mediaplay("sfx/demo-quest.wav", { track: "sfx", loop: 0 })
    mwin("Destiny: They've taken the MacGuffin. Our proud school mascot.")
    mwin("Rowan: We used to stick chewing gum in its mouth.")
    mwin("Destiny: And now we're responsible adults. Go get it back.")
    wait()
    mwincls()
    mwin("Rowan: Who's on the response team?")
    mwin("Destiny: You. Recruitment's frozen.")
    mwin("Rowan: I'm a software engineer. And I did fencing for one semester.")
    mwin("Destiny: Hardware problem. Most experienced swordsman. Head east into the woods!")
    wait()
    mwincls()
    end()
}
mwin("Destiny: The woods are east of the plaza. Watch out for slimes and check the shop first if you need potions.")
wait()
mwincls()
