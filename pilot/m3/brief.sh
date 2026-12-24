#!/bin/sh
# Prints the operator brief for case number $1 and sets the simulated clock to its day.
here=$(cd "$(dirname "$0")" && pwd)
c=$(jq -c --argjson n "$1" '.[] | select(.case_no==$n)' "$here/run/cases.json")
day=$(echo "$c" | jq -r .day)
jq -n --arg d "$day" '{today:$d}' > /tmp/m3world/clock.json
sed -e "s|{{GOAL}}|$(echo "$c" | jq -r .goal)|" -e "s|{{DAY}}|$day|" -e "s|{{OP}}|$(echo "$c" | jq -r .op)|g" \
    -e "s|{{CASE_ID}}|$(echo "$c" | jq -r .hub_case_id)|" -e "s|{{ACTOR}}|ap-agent-c$(printf %02d "$1")|" "$here/operator-brief.md"
